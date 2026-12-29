import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNotNull, lte, or, sql } from "drizzle-orm";
import {
  DEFAULT_LEASE_MS,
  DEFAULT_MAX_CATCH_UP_RUNS,
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_CRON_SCAN_SLOTS,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_RUN_LIST_LIMIT,
  DEFAULT_SCHEDULER_TICK_INTERVAL_MS,
  DEFAULT_STALE_AFTER_MS,
  MAX_RUN_LIST_LIMIT,
  MINUTE_MS,
} from "../constants.js";
import { AppError, toErrorMessage } from "../errors.js";
import type { JobRunStatus, MisfirePolicy, ScheduleTrigger } from "../types/primitives.js";
import { clampLimit, nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import type { DomainDb } from "./storage/db.js";
import { jobRuns, jobs } from "./storage/schema.js";

export interface JobSummary {
  jobId: string;
  operationId: string;
  extensionId: string | null;
  ownerActorId: string;
  grantId: string | null;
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

export interface OperationExecutionContext {
  runId: string;
  jobId: string;
  scheduledFor: string;
  fencingToken: number;
  ownerActorId: string;
  grantId: string | null;
  signal: AbortSignal;
}

export interface RegisteredJobOperation {
  operationId: string;
  hasWrites: boolean;
  execute(ctx: OperationExecutionContext): Promise<void>;
}

export interface SchedulerOptions {
  domainDb: DomainDb;
  audit?: AuditLogger;
  workerId?: string;
  leaseDurationMs?: number;
  maxConcurrentRuns?: number;
  maxCatchUpRuns?: number;
  tickIntervalMs?: number;
  now?: () => number;
}

export interface Scheduler {
  registerOperation(op: RegisteredJobOperation): void;
  upsertJob(input: {
    jobId: string;
    operationId: string;
    extensionId?: string;
    ownerActorId: string;
    grantId?: string | null;
    trigger: ScheduleTrigger;
    misfirePolicy: MisfirePolicy;
    enabled?: boolean;
    staleAfterMs?: number;
  }): JobSummary;
  setEnabled(jobId: string, enabled: boolean): JobSummary;
  listJobs(): JobSummary[];
  listRuns(jobId?: string, limit?: number): JobRunSummary[];
  triggerManual(jobId: string, actorId: string): JobRunSummary;
  claimRun(runId: string, workerId?: string): JobRunSummary | null;
  renewLease(runId: string, fencingToken: number, workerId?: string): boolean;
  settleRun(
    runId: string,
    fencingToken: number,
    status: Exclude<JobRunStatus, "pending" | "running">,
    errorMessage?: string,
  ): boolean;
  recoverOnStartup(nowMs?: number): { abortedReadOnly: number; interruptedUnknown: number };
  tick(nowMs?: number): Promise<{ enqueued: number; dispatched: number }>;
  start(): void;
  stop(): Promise<void>;
}

type JobRow = typeof jobs.$inferSelect;
type JobRunRow = typeof jobRuns.$inferSelect;

interface ParsedCronField {
  values: Set<number>;
}

interface ParsedCron {
  minute: ParsedCronField;
  hour: ParsedCronField;
  dayOfMonth: ParsedCronField;
  month: ParsedCronField;
  dayOfWeek: ParsedCronField;
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function parseCronField(field: string, min: number, max: number): ParsedCronField {
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) throw new AppError("BAD_REQUEST", `Empty cron field segment in "${field}"`);

    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart ? Number.parseInt(stepPart, 10) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new AppError("BAD_REQUEST", `Invalid cron step "${stepPart}" in "${field}"`);
    }

    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart?.includes("-")) {
        const [aStr, bStr] = rangePart.split("-");
        start = Number.parseInt(aStr ?? "", 10);
        end = Number.parseInt(bStr ?? "", 10);
      } else {
        start = Number.parseInt(rangePart ?? "", 10);
        end = stepPart ? max : start;
      }
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < min ||
        end > max ||
        start > end
      ) {
        throw new AppError(
          "BAD_REQUEST",
          `Cron range "${rangePart}" out of bounds [${min}, ${max}]`,
        );
      }
    }

    for (let v = start; v <= end; v += step) {
      values.add(v);
    }
  }
  return { values };
}

function parseCronExpression(expr: string, timezone: string): ParsedCron {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new AppError("BAD_REQUEST", `Invalid timezone "${timezone}"`);
  }
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new AppError("BAD_REQUEST", `Cron expression must have 5 fields: "${expr}"`);
  }
  return {
    minute: parseCronField(fields[0] ?? "", 0, 59),
    hour: parseCronField(fields[1] ?? "", 0, 23),
    dayOfMonth: parseCronField(fields[2] ?? "", 1, 31),
    month: parseCronField(fields[3] ?? "", 1, 12),
    dayOfWeek: parseCronField(fields[4] ?? "", 0, 6),
  };
}

function getZonedParts(ms: number, formatter: Intl.DateTimeFormat) {
  const map: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (
      part.type === "minute" ||
      part.type === "hour" ||
      part.type === "day" ||
      part.type === "month"
    ) {
      map[part.type] = Number.parseInt(part.value, 10);
    } else if (part.type === "weekday") {
      map.weekday = WEEKDAY_INDEX[part.value] ?? 0;
    }
  }
  return {
    minute: map.minute ?? 0,
    hour: (map.hour ?? 0) % 24,
    day: map.day ?? 1,
    month: map.month ?? 1,
    weekday: map.weekday ?? 0,
  };
}

function computeNextCronTime(expr: string, timezone: string, afterMs: number): number {
  const parsed = parseCronExpression(expr, timezone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  });

  // Search up to 366 days ahead at 1-minute resolution.
  let candidate = Math.floor(afterMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const maxCandidate = afterMs + 366 * 24 * 60 * MINUTE_MS;
  while (candidate <= maxCandidate) {
    const parts = getZonedParts(candidate, formatter);
    if (
      parsed.month.values.has(parts.month) &&
      parsed.dayOfMonth.values.has(parts.day) &&
      parsed.dayOfWeek.values.has(parts.weekday) &&
      parsed.hour.values.has(parts.hour) &&
      parsed.minute.values.has(parts.minute)
    ) {
      return candidate;
    }
    candidate += MINUTE_MS;
  }
  throw new AppError(
    "BAD_REQUEST",
    `Could not find next occurrence for cron "${expr}" within 1 year`,
  );
}

function validateTrigger(trigger: ScheduleTrigger): void {
  switch (trigger.type) {
    case "manual":
      return;
    case "once":
      if (!Number.isFinite(Date.parse(trigger.runAt))) {
        throw new AppError("BAD_REQUEST", `Invalid once.runAt timestamp: "${trigger.runAt}"`);
      }
      return;
    case "interval":
      if (!Number.isFinite(trigger.everyMs) || trigger.everyMs < DEFAULT_MIN_INTERVAL_MS) {
        throw new AppError("BAD_REQUEST", `interval.everyMs must be >= ${DEFAULT_MIN_INTERVAL_MS}`);
      }
      return;
    case "cron":
      parseCronExpression(trigger.expr, trigger.timezone);
      return;
  }
}

function computeInitialNextRunAt(trigger: ScheduleTrigger, nowMs: number): string | null {
  switch (trigger.type) {
    case "manual":
      return null;
    case "once":
      return new Date(Date.parse(trigger.runAt)).toISOString();
    case "interval":
      return new Date(nowMs + trigger.everyMs).toISOString();
    case "cron":
      return new Date(computeNextCronTime(trigger.expr, trigger.timezone, nowMs)).toISOString();
  }
}

function collectDueSlots(
  trigger: ScheduleTrigger,
  nextRunAtIso: string,
  nowMs: number,
  maxSlots: number,
): { dueSlots: string[]; nextRunAt: string | null } {
  const firstMs = Date.parse(nextRunAtIso);
  if (!Number.isFinite(firstMs) || firstMs > nowMs) {
    return { dueSlots: [], nextRunAt: nextRunAtIso };
  }

  if (trigger.type === "manual") {
    return { dueSlots: [], nextRunAt: null };
  }
  if (trigger.type === "once") {
    return { dueSlots: [new Date(firstMs).toISOString()], nextRunAt: null };
  }

  const dueSlots: string[] = [];
  let cursorMs = firstMs;
  let scanned = 0;

  while (cursorMs <= nowMs && scanned < DEFAULT_MAX_CRON_SCAN_SLOTS) {
    dueSlots.push(new Date(cursorMs).toISOString());
    scanned += 1;
    cursorMs =
      trigger.type === "interval"
        ? cursorMs + trigger.everyMs
        : computeNextCronTime(trigger.expr, trigger.timezone, cursorMs);
  }

  const nextFutureMs =
    cursorMs > nowMs
      ? cursorMs
      : trigger.type === "interval"
        ? nowMs + trigger.everyMs
        : computeNextCronTime(trigger.expr, trigger.timezone, nowMs);

  return {
    dueSlots: dueSlots.slice(-maxSlots),
    nextRunAt: new Date(nextFutureMs).toISOString(),
  };
}

function rowToJob(row: JobRow, nowMs: number): JobSummary {
  const trigger = JSON.parse(row.triggerJson) as ScheduleTrigger;
  const isStale =
    trigger.type === "manual"
      ? false
      : !row.lastSuccessAt || nowMs - Date.parse(row.lastSuccessAt) > row.staleAfterMs;
  return {
    jobId: row.jobId,
    operationId: row.operationId,
    extensionId: row.extensionId,
    ownerActorId: row.ownerActorId,
    grantId: row.grantId,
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

/**
 * In-process single-instance scheduler backed by SQLite `jobs` and `job_runs` via Drizzle ORM.
 * Guarantees:
 * - at-most-once enqueue per `(job_id, scheduled_for)` via UNIQUE constraint
 * - monotonic `fencing_token` checked on every lease renewal and completion write
 * - crash recovery marks read-only runs `aborted` and write runs `interrupted_unknown`
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { domainDb } = options;
  const workerId = options.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_MS;
  const maxConcurrentRuns = options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS;
  const maxCatchUpRuns = options.maxCatchUpRuns ?? DEFAULT_MAX_CATCH_UP_RUNS;
  const tickIntervalMs = options.tickIntervalMs ?? DEFAULT_SCHEDULER_TICK_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());

  const operations = new Map<string, RegisteredJobOperation>();
  const activeControllers = new Map<
    string,
    { controller: AbortController; hasWrites: boolean; promise: Promise<void> }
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

  const dispatchClaimedRun = (run: JobRunSummary, job: JobRow) => {
    const op = operations.get(job.operationId);
    if (!op) {
      settleRun(
        run.runId,
        run.fencingToken,
        "failed",
        `Operation not registered: ${job.operationId}`,
      );
      return;
    }

    const controller = new AbortController();
    const promise = (async () => {
      try {
        await op.execute({
          runId: run.runId,
          jobId: job.jobId,
          scheduledFor: run.scheduledFor,
          fencingToken: run.fencingToken,
          ownerActorId: job.ownerActorId,
          grantId: job.grantId,
          signal: controller.signal,
        });
        settleRun(run.runId, run.fencingToken, "succeeded");
      } catch (err) {
        const message = toErrorMessage(err, String(err));
        if (controller.signal.aborted && !op.hasWrites) {
          settleRun(run.runId, run.fencingToken, "aborted", "Aborted during shutdown");
        } else if (op.hasWrites) {
          settleRun(run.runId, run.fencingToken, "interrupted_unknown", message);
        } else {
          settleRun(run.runId, run.fencingToken, "failed", message);
        }
      } finally {
        activeControllers.delete(run.runId);
      }
    })();

    activeControllers.set(run.runId, { controller, hasWrites: op.hasWrites, promise });
  };

  return {
    registerOperation: (op) => {
      operations.set(op.operationId, op);
    },

    upsertJob: (input) => {
      validateTrigger(input.trigger);
      const nowMs = now();
      const values = {
        jobId: input.jobId,
        operationId: input.operationId,
        extensionId: input.extensionId ?? null,
        ownerActorId: input.ownerActorId,
        grantId: input.grantId ?? null,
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
            operationId: values.operationId,
            extensionId: values.extensionId,
            ownerActorId: values.ownerActorId,
            grantId: values.grantId,
            triggerJson: values.triggerJson,
            misfirePolicy: values.misfirePolicy,
            enabled: values.enabled,
            staleAfterMs: values.staleAfterMs,
            nextRunAt: values.nextRunAt,
            updatedAt: values.updatedAt,
          },
        })
        .run();
      return rowToJob(getJobRow(input.jobId), nowMs);
    },

    setEnabled: (jobId, enabled) => {
      getJobRow(jobId);
      const nowMs = now();
      domainDb.orm
        .update(jobs)
        .set({ enabled, updatedAt: new Date(nowMs).toISOString() })
        .where(eq(jobs.jobId, jobId))
        .run();
      return rowToJob(getJobRow(jobId), nowMs);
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
        .orderBy(desc(jobRuns.scheduledFor), desc(sql`rowid`))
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
        grantId: job.grantId ?? undefined,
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
    settleRun,

    recoverOnStartup: (nowMs = now()) => {
      const currentIso = nowIso(() => nowMs);
      let abortedReadOnly = 0;
      let interruptedUnknown = 0;

      domainDb.runTransaction(() => {
        const dangling = domainDb.orm
          .select({
            runId: jobRuns.runId,
            jobId: jobRuns.jobId,
            operationId: jobs.operationId,
            ownerActorId: jobs.ownerActorId,
          })
          .from(jobRuns)
          .innerJoin(jobs, eq(jobs.jobId, jobRuns.jobId))
          .where(eq(jobRuns.status, "running"))
          .all();

        for (const row of dangling) {
          const op = operations.get(row.operationId);
          const isReadOnly = Boolean(op && !op.hasWrites);
          const nextStatus: JobRunStatus = isReadOnly ? "aborted" : "interrupted_unknown";
          const reason = isReadOnly
            ? "Aborted read-only run after restart"
            : "Interrupted write-capable run after restart; manual verification required";

          domainDb.orm
            .update(jobRuns)
            .set({
              status: nextStatus,
              errorMessage: reason,
              leaseOwner: null,
              leaseExpiresAt: null,
              finishedAt: currentIso,
            })
            .where(eq(jobRuns.runId, row.runId))
            .run();

          if (isReadOnly) {
            abortedReadOnly += 1;
          } else {
            interruptedUnknown += 1;
            domainDb.orm
              .update(jobs)
              .set({
                consecutiveFailures: sql`${jobs.consecutiveFailures} + 1`,
                updatedAt: currentIso,
              })
              .where(eq(jobs.jobId, row.jobId))
              .run();
          }

          options.audit?.record({
            actorId: `scheduler:${row.jobId}`,
            ownerActorId: row.ownerActorId,
            action: "scheduler.recover",
            targetUri: `coco:job:${row.jobId}`,
            outcome: isReadOnly ? "ok" : "unknown",
            detail: { runId: row.runId, status: nextStatus },
          });
        }
      });

      return { abortedReadOnly, interruptedUnknown };
    },

    tick: runTick,

    start: () => {
      if (timer || stopping) return;
      timer = setInterval(() => {
        void runTick().catch((err: unknown) => {
          console.warn("[coco] scheduler tick failed:", err);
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
        if (!entry.hasWrites) {
          entry.controller.abort();
        }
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
        const trigger = JSON.parse(job.triggerJson) as ScheduleTrigger;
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

    const availableSlots = Math.max(0, maxConcurrentRuns - activeControllers.size);
    let dispatched = 0;
    if (availableSlots > 0) {
      const pendingRows = domainDb.orm
        .select({ runId: jobRuns.runId, jobId: jobRuns.jobId })
        .from(jobRuns)
        .where(eq(jobRuns.status, "pending"))
        .orderBy(asc(jobRuns.scheduledFor))
        .limit(availableSlots)
        .all();

      for (const pending of pendingRows) {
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
