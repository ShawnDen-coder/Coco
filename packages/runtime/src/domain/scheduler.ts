import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNotNull, lte, or, sql } from "drizzle-orm";
import {
  DEFAULT_LEASE_MS,
  DEFAULT_MAX_CATCH_UP_RUNS,
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_RUN_LIST_LIMIT,
  DEFAULT_SCHEDULER_TICK_INTERVAL_MS,
  DEFAULT_STALE_AFTER_MS,
  MAX_RUN_LIST_LIMIT,
} from "../constants.js";
import { AppError, toErrorMessage } from "../errors.js";
import { diagnosticErrorCode, diagnosticSubject, logDiagnostic } from "../logger.js";
import {
  type JobRunStatus,
  type MisfirePolicy,
  type ScheduledModel,
  ScheduledModelSchema,
  type ScheduleTargetMode,
  type ScheduleTrigger,
} from "../types/primitives.js";
import { clampLimit, nowIso, parseJsonOrNull } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import { collectDueSlots, computeInitialNextRunAt, validateTrigger } from "./cron.js";
import type { DomainDb } from "./storage/db.js";
import { jobRuns, jobs } from "./storage/schema/index.js";

export interface JobSummary {
  jobId: string;
  title: string;
  prompt: string;
  model: ScheduledModel | null;
  targetMode: ScheduleTargetMode;
  targetSessionId: string | null;
  ownerActorId: string;
  trigger: ScheduleTrigger;
  misfirePolicy: MisfirePolicy;
  enabled: boolean;
  staleAfterMs: number;
  nextRunAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  isStale: boolean;
  updatedAt: string;
}

export interface JobRunSummary {
  runId: string;
  jobId: string;
  sessionId: string | null;
  scheduledFor: string;
  triggerSource: "schedule" | "manual";
  status: JobRunStatus;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  fencingToken: number;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PromptExecutionContext {
  runId: string;
  jobId: string;
  title: string;
  prompt: string;
  model: ScheduledModel | null;
  targetMode: ScheduleTargetMode;
  targetSessionId: string | null;
  scheduledFor: string;
  fencingToken: number;
  ownerActorId: string;
  signal: AbortSignal;
  recordSession(sessionId: string): boolean;
}

export interface JobExecutionFailure {
  status: "waiting_approval" | "failed" | "interrupted_unknown";
  errorMessage?: string;
}

export type PromptJobExecutor = (
  ctx: PromptExecutionContext,
) => Promise<void> | Promise<JobExecutionFailure | undefined>;

export interface UpsertJobInput {
  jobId?: string;
  title: string;
  prompt: string;
  model?: ScheduledModel | null;
  targetMode?: ScheduleTargetMode;
  targetSessionId?: string | null;
  ownerActorId: string;
  trigger: ScheduleTrigger;
  misfirePolicy: MisfirePolicy;
  enabled?: boolean;
  staleAfterMs?: number;
}

export interface SchedulerOptions {
  domainDb: DomainDb;
  audit?: AuditLogger;
  executePrompt?: PromptJobExecutor;
  workerId?: string;
  leaseDurationMs?: number;
  maxConcurrentRuns?: number;
  maxCatchUpRuns?: number;
  tickIntervalMs?: number;
  now?: () => number;
}

export interface Scheduler {
  setPromptExecutor(executor: PromptJobExecutor): void;
  upsertJob(input: UpsertJobInput): JobSummary;
  setEnabled(jobId: string, enabled: boolean): JobSummary;
  deleteJob(jobId: string): JobSummary;
  listJobs(): JobSummary[];
  listRuns(jobId?: string, limit?: number): JobRunSummary[];
  triggerManual(jobId: string, actorId: string): JobRunSummary;
  claimRun(runId: string, workerId?: string): JobRunSummary | null;
  renewLease(runId: string, fencingToken: number, workerId?: string): boolean;
  recordRunSession(runId: string, fencingToken: number, sessionId: string): boolean;
  settleRun(
    runId: string,
    fencingToken: number,
    status: Exclude<JobRunStatus, "pending" | "running">,
    errorMessage?: string,
  ): boolean;
  recoverOnStartup(nowMs?: number): { interruptedUnknown: number };
  tick(nowMs?: number): Promise<{ enqueued: number; dispatched: number }>;
  start(): void;
  stop(): Promise<void>;
}

type JobRow = typeof jobs.$inferSelect;
type JobRunRow = typeof jobRuns.$inferSelect;

function parseScheduledModel(raw: string | null): ScheduledModel | null {
  if (!raw) return null;
  const parsed = parseJsonOrNull<unknown>(raw);
  if (!parsed) return null;
  const res = ScheduledModelSchema.safeParse(parsed);
  return res.success ? res.data : null;
}

function rowToJob(row: JobRow, nowMs: number): JobSummary {
  const trigger = JSON.parse(row.triggerJson) as ScheduleTrigger;
  const isStale =
    trigger.type === "manual"
      ? false
      : !row.lastSuccessAt || nowMs - Date.parse(row.lastSuccessAt) > row.staleAfterMs;
  return {
    jobId: row.jobId,
    title: row.title || row.jobId,
    prompt: row.prompt,
    model: parseScheduledModel(row.modelJson),
    targetMode: row.targetMode,
    targetSessionId: row.targetSessionId,
    ownerActorId: row.ownerActorId,
    trigger,
    misfirePolicy: row.misfirePolicy,
    enabled: row.enabled,
    staleAfterMs: row.staleAfterMs,
    nextRunAt: row.nextRunAt,
    lastSuccessAt: row.lastSuccessAt,
    consecutiveFailures: row.consecutiveFailures,
    isStale,
    updatedAt: row.updatedAt,
  };
}

function rowToRun(row: JobRunRow): JobRunSummary {
  return {
    runId: row.runId,
    jobId: row.jobId,
    sessionId: row.sessionId,
    scheduledFor: row.scheduledFor,
    triggerSource: row.triggerSource,
    status: row.status,
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: row.leaseExpiresAt,
    fencingToken: row.fencingToken,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function createRunLeases(
  domainDb: DomainDb,
  workerId: string,
  leaseDurationMs: number,
  now: () => number,
) {
  const claimRun = (runId: string, claimant = workerId): JobRunSummary | null => {
    return domainDb.runTransaction(() => {
      const nowMs = now();
      const currentIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + leaseDurationMs).toISOString();
      const res = domainDb.orm
        .update(jobRuns)
        .set({
          status: "running",
          leaseOwner: claimant,
          leaseExpiresAt: expiresIso,
          fencingToken: sql`${jobRuns.fencingToken} + 1`,
          startedAt: sql`COALESCE(${jobRuns.startedAt}, ${currentIso})`,
        })
        .where(
          and(
            eq(jobRuns.runId, runId),
            or(
              eq(jobRuns.status, "pending"),
              and(eq(jobRuns.status, "running"), lte(jobRuns.leaseExpiresAt, currentIso)),
            ),
          ),
        )
        .run();
      if (Number(res.changes) === 0) return null;
      const updated = domainDb.orm.select().from(jobRuns).where(eq(jobRuns.runId, runId)).get();
      return updated ? rowToRun(updated) : null;
    });
  };

  const renewLease = (runId: string, fencingToken: number, claimant = workerId): boolean => {
    const expiresIso = new Date(now() + leaseDurationMs).toISOString();
    const res = domainDb.orm
      .update(jobRuns)
      .set({ leaseExpiresAt: expiresIso })
      .where(
        and(
          eq(jobRuns.runId, runId),
          eq(jobRuns.status, "running"),
          eq(jobRuns.leaseOwner, claimant),
          eq(jobRuns.fencingToken, fencingToken),
        ),
      )
      .run();
    return Number(res.changes) > 0;
  };

  const recordRunSession = (runId: string, fencingToken: number, sessionId: string): boolean => {
    const res = domainDb.orm
      .update(jobRuns)
      .set({ sessionId })
      .where(
        and(
          eq(jobRuns.runId, runId),
          eq(jobRuns.status, "running"),
          eq(jobRuns.fencingToken, fencingToken),
        ),
      )
      .run();
    return Number(res.changes) > 0;
  };

  const settleRun = (
    runId: string,
    fencingToken: number,
    status: Exclude<JobRunStatus, "pending" | "running">,
    errorMessage?: string,
  ): boolean => {
    return domainDb.runTransaction(() => {
      const currentIso = nowIso(now);
      const run = domainDb.orm
        .select({ jobId: jobRuns.jobId })
        .from(jobRuns)
        .where(eq(jobRuns.runId, runId))
        .get();
      if (!run) return false;

      const res = domainDb.orm
        .update(jobRuns)
        .set({
          status,
          errorMessage: errorMessage ?? null,
          leaseOwner: null,
          leaseExpiresAt: null,
          finishedAt: currentIso,
        })
        .where(
          and(
            eq(jobRuns.runId, runId),
            eq(jobRuns.status, "running"),
            eq(jobRuns.fencingToken, fencingToken),
          ),
        )
        .run();
      if (Number(res.changes) === 0) return false;

      if (status === "succeeded") {
        domainDb.orm
          .update(jobs)
          .set({ lastSuccessAt: currentIso, consecutiveFailures: 0, updatedAt: currentIso })
          .where(eq(jobs.jobId, run.jobId))
          .run();
      } else if (status === "failed" || status === "interrupted_unknown") {
        domainDb.orm
          .update(jobs)
          .set({
            consecutiveFailures: sql`${jobs.consecutiveFailures} + 1`,
            updatedAt: currentIso,
          })
          .where(eq(jobs.jobId, run.jobId))
          .run();
      }
      return true;
    });
  };
  return { claimRun, renewLease, recordRunSession, settleRun };
}

/**
 * In-process single-instance scheduler for Coco prompt tasks backed by SQLite
 * `jobs` and `job_runs` via Drizzle ORM.
 * Guarantees:
 * - at-most-once enqueue per `(job_id, scheduled_for)` via UNIQUE constraint
 * - monotonic `fencing_token` checked on every lease renewal, session link, and completion write
 * - fail-closed crash recovery marks dangling runs `interrupted_unknown` (never blind replay)
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { domainDb } = options;
  const workerId = options.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_MS;
  const maxConcurrentRuns = options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS;
  const maxCatchUpRuns = options.maxCatchUpRuns ?? DEFAULT_MAX_CATCH_UP_RUNS;
  const tickIntervalMs = options.tickIntervalMs ?? DEFAULT_SCHEDULER_TICK_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());

  let promptExecutor = options.executePrompt;
  const activeControllers = new Map<
    string,
    { jobId: string; controller: AbortController; promise: Promise<void> }
  >();
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;

  const insertRunIfAbsent = (
    jobId: string,
    scheduledFor: string,
    triggerSource: "schedule" | "manual",
  ): JobRunRow | null => {
    const runId = randomUUID();
    const res = domainDb.orm
      .insert(jobRuns)
      .values({ runId, jobId, scheduledFor, triggerSource, status: "pending", fencingToken: 0 })
      .onConflictDoNothing()
      .run();
    if (Number(res.changes) === 0) return null;
    return domainDb.orm.select().from(jobRuns).where(eq(jobRuns.runId, runId)).get() ?? null;
  };

  const getJobRow = (jobId: string): JobRow => {
    const row = domainDb.orm.select().from(jobs).where(eq(jobs.jobId, jobId)).get();
    if (!row) throw new AppError("NOT_FOUND", `Job not found: ${jobId}`);
    return row;
  };

  const { claimRun, renewLease, recordRunSession, settleRun } = createRunLeases(
    domainDb,
    workerId,
    leaseDurationMs,
    now,
  );

  const dispatchClaimedRun = (run: JobRunSummary, job: JobRow) => {
    if (!promptExecutor) {
      settleRun(run.runId, run.fencingToken, "failed", "任务执行器未就绪");
      return;
    }

    const controller = new AbortController();
    const heartbeatMs = Math.max(1_000, Math.floor(leaseDurationMs / 3));
    const heartbeat = setInterval(() => {
      if (!renewLease(run.runId, run.fencingToken)) {
        clearInterval(heartbeat);
        controller.abort();
      }
    }, heartbeatMs);
    heartbeat.unref?.();

    const executor = promptExecutor;
    const promise = (async () => {
      try {
        const result = await executor({
          runId: run.runId,
          jobId: job.jobId,
          title: job.title || job.jobId,
          prompt: job.prompt,
          model: parseScheduledModel(job.modelJson),
          targetMode: job.targetMode,
          targetSessionId: job.targetSessionId,
          scheduledFor: run.scheduledFor,
          fencingToken: run.fencingToken,
          ownerActorId: job.ownerActorId,
          signal: controller.signal,
          recordSession: (sessionId) => recordRunSession(run.runId, run.fencingToken, sessionId),
        });
        settleRun(run.runId, run.fencingToken, result?.status ?? "succeeded", result?.errorMessage);
      } catch (err) {
        const message = toErrorMessage(err, String(err));
        settleRun(
          run.runId,
          run.fencingToken,
          controller.signal.aborted ? "interrupted_unknown" : "failed",
          message,
        );
      } finally {
        clearInterval(heartbeat);
        activeControllers.delete(run.runId);
      }
    })();

    activeControllers.set(run.runId, {
      jobId: job.jobId,
      controller,
      promise,
    });
  };

  return {
    setPromptExecutor: (executor) => {
      promptExecutor = executor;
    },

    upsertJob: (input) => {
      const title = input.title.trim();
      const prompt = input.prompt.trim();
      if (!title) {
        throw new AppError("BAD_REQUEST", "请填写任务名称");
      }
      if (!prompt) {
        throw new AppError("BAD_REQUEST", "请填写提示词");
      }
      const targetMode: ScheduleTargetMode = input.targetMode ?? "new_session";
      const targetSessionId =
        targetMode === "existing_session" ? (input.targetSessionId?.trim() ?? null) : null;
      if (targetMode === "existing_session" && !targetSessionId) {
        throw new AppError("BAD_REQUEST", "请选择目标对话");
      }
      if (input.model) {
        const parsed = ScheduledModelSchema.safeParse(input.model);
        if (!parsed.success) {
          throw new AppError("BAD_REQUEST", "模型配置无效");
        }
      }
      validateTrigger(input.trigger);
      const jobId = input.jobId?.trim() || `job-${randomUUID().slice(0, 8)}`;
      const nowMs = now();
      const values = {
        jobId,
        title,
        prompt,
        modelJson: input.model ? JSON.stringify(input.model) : null,
        targetMode,
        targetSessionId,
        ownerActorId: input.ownerActorId,
        triggerJson: JSON.stringify(input.trigger),
        misfirePolicy: input.misfirePolicy,
        enabled: input.enabled !== false,
        staleAfterMs: input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
        nextRunAt: computeInitialNextRunAt(input.trigger, nowMs),
        updatedAt: new Date(nowMs).toISOString(),
      };
      domainDb.orm
        .insert(jobs)
        .values(values)
        .onConflictDoUpdate({
          target: jobs.jobId,
          set: {
            title: values.title,
            prompt: values.prompt,
            modelJson: values.modelJson,
            targetMode: values.targetMode,
            targetSessionId: values.targetSessionId,
            ownerActorId: values.ownerActorId,
            triggerJson: values.triggerJson,
            misfirePolicy: values.misfirePolicy,
            enabled: values.enabled,
            staleAfterMs: values.staleAfterMs,
            nextRunAt: values.nextRunAt,
            updatedAt: values.updatedAt,
          },
        })
        .run();
      return rowToJob(getJobRow(jobId), nowMs);
    },

    setEnabled: (jobId, enabled) => {
      const existing = getJobRow(jobId);
      const nowMs = now();
      let nextRunAt = existing.nextRunAt;
      if (enabled && !existing.enabled) {
        const trigger = parseJsonOrNull<ScheduleTrigger>(existing.triggerJson);
        if (trigger) {
          nextRunAt = computeInitialNextRunAt(trigger, nowMs);
        }
      }
      domainDb.orm
        .update(jobs)
        .set({ enabled, nextRunAt, updatedAt: new Date(nowMs).toISOString() })
        .where(eq(jobs.jobId, jobId))
        .run();
      return rowToJob(getJobRow(jobId), nowMs);
    },

    deleteJob: (jobId) => {
      const existing = getJobRow(jobId);
      for (const entry of activeControllers.values()) {
        if (entry.jobId === jobId) {
          throw new AppError("CONFLICT", "任务正在运行中，请等待结束后再删除");
        }
      }
      const deleted = rowToJob(existing, now());
      domainDb.runTransaction(() => {
        domainDb.orm.delete(jobRuns).where(eq(jobRuns.jobId, jobId)).run();
        domainDb.orm.delete(jobs).where(eq(jobs.jobId, jobId)).run();
      });
      return deleted;
    },

    listJobs: () => {
      const nowMs = now();
      const rows = domainDb.orm.select().from(jobs).orderBy(asc(jobs.jobId)).all();
      return rows.map((row) => rowToJob(row, nowMs));
    },

    listRuns: (jobId, limit = DEFAULT_RUN_LIST_LIMIT) => {
      const bounded = clampLimit(limit, DEFAULT_RUN_LIST_LIMIT, MAX_RUN_LIST_LIMIT);
      const base = domainDb.orm.select().from(jobRuns);
      const rows = (jobId ? base.where(eq(jobRuns.jobId, jobId)) : base)
        .orderBy(
          desc(
            sql`CASE WHEN ${jobRuns.scheduledFor} LIKE 'manual:%' THEN substr(${jobRuns.scheduledFor}, 8, 24) ELSE ${jobRuns.scheduledFor} END`,
          ),
          desc(sql`rowid`),
        )
        .limit(bounded)
        .all();
      return rows.map(rowToRun);
    },

    triggerManual: (jobId, actorId) => {
      const job = getJobRow(jobId);
      const scheduledFor = `manual:${nowIso(now)}:${randomUUID().slice(0, 8)}`;
      const inserted = insertRunIfAbsent(job.jobId, scheduledFor, "manual");
      if (!inserted) {
        throw new AppError("CONFLICT", `Failed to enqueue manual run for job "${jobId}"`);
      }
      options.audit?.record({
        actorId,
        ownerActorId: job.ownerActorId,
        action: "scheduler.triggerManual",
        targetUri: `coco:job:${job.jobId}`,
        outcome: "ok",
        detail: { runId: inserted.runId },
      });
      if (activeControllers.size < maxConcurrentRuns) {
        const claimed = claimRun(inserted.runId);
        if (claimed) {
          dispatchClaimedRun(claimed, job);
          return claimed;
        }
      }
      return rowToRun(inserted);
    },

    claimRun,
    renewLease,
    recordRunSession,
    settleRun,

    recoverOnStartup: (nowMs = now()) => {
      const currentIso = nowIso(() => nowMs);
      let interruptedUnknown = 0;

      domainDb.runTransaction(() => {
        const dangling = domainDb.orm
          .select({
            runId: jobRuns.runId,
            jobId: jobRuns.jobId,
            ownerActorId: jobs.ownerActorId,
          })
          .from(jobRuns)
          .innerJoin(jobs, eq(jobs.jobId, jobRuns.jobId))
          .where(eq(jobRuns.status, "running"))
          .all();

        for (const row of dangling) {
          const reason = "应用重启导致运行中断，请打开对应对话核验后再决定是否重跑";

          domainDb.orm
            .update(jobRuns)
            .set({
              status: "interrupted_unknown",
              errorMessage: reason,
              leaseOwner: null,
              leaseExpiresAt: null,
              finishedAt: currentIso,
            })
            .where(eq(jobRuns.runId, row.runId))
            .run();

          interruptedUnknown += 1;
          domainDb.orm
            .update(jobs)
            .set({
              consecutiveFailures: sql`${jobs.consecutiveFailures} + 1`,
              updatedAt: currentIso,
            })
            .where(eq(jobs.jobId, row.jobId))
            .run();

          options.audit?.record({
            actorId: `scheduler:${row.jobId}`,
            ownerActorId: row.ownerActorId,
            action: "scheduler.recover",
            targetUri: `coco:job:${row.jobId}`,
            outcome: "unknown",
            detail: { runId: row.runId, status: "interrupted_unknown" },
          });
        }
      });

      return { interruptedUnknown };
    },

    tick: runTick,

    start: () => {
      if (timer || stopping) return;
      timer = setInterval(() => {
        void runTick().catch((err: unknown) => {
          logDiagnostic("scheduler.tick_failed", { errorCode: diagnosticErrorCode(err) });
        });
      }, tickIntervalMs);
      timer.unref?.();
    },

    stop: async () => {
      stopping = true;
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
      const inFlight = [...activeControllers.values()];
      for (const entry of inFlight) {
        entry.controller.abort();
      }
      await Promise.allSettled(inFlight.map((entry) => entry.promise));
    },
  };

  async function runTick(nowMs = now()): Promise<{ enqueued: number; dispatched: number }> {
    if (stopping) return { enqueued: 0, dispatched: 0 };
    const currentIso = nowIso(() => nowMs);
    let enqueued = 0;

    domainDb.runTransaction(() => {
      const dueJobs = domainDb.orm
        .select()
        .from(jobs)
        .where(
          and(eq(jobs.enabled, true), isNotNull(jobs.nextRunAt), lte(jobs.nextRunAt, currentIso)),
        )
        .all();

      for (const job of dueJobs) {
        let trigger: ScheduleTrigger;
        try {
          trigger = JSON.parse(job.triggerJson) as ScheduleTrigger;
        } catch (err) {
          logDiagnostic("scheduler.invalid_trigger", {
            subjectRef: diagnosticSubject(job.jobId),
            errorCode: diagnosticErrorCode(err),
          });
          continue;
        }
        const maxSlots = job.misfirePolicy === "catch_up" ? maxCatchUpRuns : 1;
        const { dueSlots, nextRunAt } = collectDueSlots(
          trigger,
          job.nextRunAt ?? currentIso,
          nowMs,
          maxSlots,
        );

        let toEnqueue = dueSlots;
        if (job.misfirePolicy === "skip") {
          toEnqueue = dueSlots.filter((slotIso) => nowMs - Date.parse(slotIso) <= job.staleAfterMs);
        } else if (job.misfirePolicy === "coalesce" && dueSlots.length > 0) {
          toEnqueue = [dueSlots[dueSlots.length - 1] as string];
        }

        for (const slotIso of toEnqueue) {
          if (insertRunIfAbsent(job.jobId, slotIso, "schedule")) {
            enqueued += 1;
          }
        }

        domainDb.orm
          .update(jobs)
          .set({ nextRunAt, updatedAt: currentIso })
          .where(eq(jobs.jobId, job.jobId))
          .run();
      }
    });

    const expiredRunningRows = domainDb.orm
      .select({
        runId: jobRuns.runId,
        jobId: jobRuns.jobId,
      })
      .from(jobRuns)
      .innerJoin(jobs, eq(jobs.jobId, jobRuns.jobId))
      .where(and(eq(jobRuns.status, "running"), lte(jobRuns.leaseExpiresAt, currentIso)))
      .all();

    for (const expired of expiredRunningRows) {
      if (activeControllers.has(expired.runId)) continue;
      // Fail closed: never auto-replay a prompt run whose lease expired.
      domainDb.runTransaction(() => {
        const res = domainDb.orm
          .update(jobRuns)
          .set({
            status: "interrupted_unknown",
            errorMessage: "租约过期，请打开对应对话核验后再决定是否重跑",
            leaseOwner: null,
            leaseExpiresAt: null,
            finishedAt: currentIso,
          })
          .where(and(eq(jobRuns.runId, expired.runId), eq(jobRuns.status, "running")))
          .run();
        if (Number(res.changes) > 0) {
          domainDb.orm
            .update(jobs)
            .set({
              consecutiveFailures: sql`${jobs.consecutiveFailures} + 1`,
              updatedAt: currentIso,
            })
            .where(eq(jobs.jobId, expired.jobId))
            .run();
          options.audit?.record({
            actorId: `scheduler:${expired.jobId}`,
            action: "scheduler.lease_expired",
            targetUri: `coco:job:${expired.jobId}`,
            outcome: "unknown",
            detail: { runId: expired.runId, status: "interrupted_unknown" },
          });
        }
      });
    }

    const availableSlots = Math.max(0, maxConcurrentRuns - activeControllers.size);
    let dispatched = 0;
    if (availableSlots > 0) {
      const pendingRows = domainDb.orm
        .select({ runId: jobRuns.runId, jobId: jobRuns.jobId })
        .from(jobRuns)
        .where(
          or(
            eq(jobRuns.status, "pending"),
            and(eq(jobRuns.status, "running"), lte(jobRuns.leaseExpiresAt, currentIso)),
          ),
        )
        .orderBy(asc(jobRuns.scheduledFor))
        .limit(availableSlots)
        .all();

      for (const pending of pendingRows) {
        if (activeControllers.has(pending.runId)) continue;
        const claimed = claimRun(pending.runId);
        if (!claimed) continue;
        const job = getJobRow(pending.jobId);
        dispatchClaimedRun(claimed, job);
        dispatched += 1;
      }
    }

    return { enqueued, dispatched };
  }
}
