import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { AuditLogger } from "./audit.js";
import type { DomainDb } from "./storage/db.js";

export type ScheduleTrigger =
  | { type: "manual" }
  | { type: "once"; runAt: string }
  | { type: "interval"; everyMs: number }
  | { type: "cron"; expr: string; timezone: string };

export type MisfirePolicy = "skip" | "coalesce" | "catch_up";

export type JobRunStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "succeeded"
  | "failed"
  | "aborted"
  | "interrupted_unknown";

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

const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_MAX_CONCURRENT = 4;
const DEFAULT_MAX_CATCH_UP = 10;
const DEFAULT_TICK_INTERVAL_MS = 10_000;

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
  // Validate IANA timezone eagerly.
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
      const weekdays: Record<string, number> = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
      };
      map.weekday = weekdays[part.value] ?? 0;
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
  let candidate = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const maxCandidate = afterMs + 366 * 24 * 60 * 60_000;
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
    candidate += 60_000;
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
      if (!Number.isFinite(trigger.everyMs) || trigger.everyMs < 1_000) {
        throw new AppError("BAD_REQUEST", `interval.everyMs must be >= 1000`);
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
  const maxScan = 500;
  let scanned = 0;

  while (cursorMs <= nowMs && scanned < maxScan) {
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

interface JobRow {
  job_id: string;
  operation_id: string;
  extension_id: string | null;
  owner_actor_id: string;
  grant_id: string | null;
  trigger_json: string;
  misfire_policy: MisfirePolicy;
  enabled: number;
  stale_after_ms: number;
  next_run_at: string | null;
  last_success_at: string | null;
  consecutive_failures: number;
  updated_at: string;
}

interface JobRunRow {
  run_id: string;
  job_id: string;
  scheduled_for: string;
  trigger_source: "schedule" | "manual";
  status: JobRunStatus;
  lease_owner: string | null;
  lease_expires_at: string | null;
  fencing_token: number;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

function rowToJob(row: JobRow, nowMs: number): JobSummary {
  const trigger = JSON.parse(row.trigger_json) as ScheduleTrigger;
  const isStale =
    trigger.type === "manual"
      ? false
      : !row.last_success_at || nowMs - Date.parse(row.last_success_at) > row.stale_after_ms;
  return {
    jobId: row.job_id,
    operationId: row.operation_id,
    extensionId: row.extension_id,
    ownerActorId: row.owner_actor_id,
    grantId: row.grant_id,
    trigger,
    misfirePolicy: row.misfire_policy,
    enabled: Boolean(row.enabled),
    staleAfterMs: row.stale_after_ms,
    nextRunAt: row.next_run_at,
    lastSuccessAt: row.last_success_at,
    consecutiveFailures: row.consecutive_failures,
    isStale,
    updatedAt: row.updated_at,
  };
}

function rowToRun(row: JobRunRow): JobRunSummary {
  return {
    runId: row.run_id,
    jobId: row.job_id,
    scheduledFor: row.scheduled_for,
    triggerSource: row.trigger_source,
    status: row.status,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    fencingToken: row.fencing_token,
    errorMessage: row.error_message,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

/**
 * In-process single-instance scheduler backed by SQLite `jobs` and `job_runs`.
 * Guarantees:
 * - at-most-once enqueue per `(job_id, scheduled_for)` via UNIQUE constraint
 * - monotonic `fencing_token` checked on every lease renewal and completion write
 * - crash recovery marks read-only runs `aborted` and write runs `interrupted_unknown`
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { domainDb } = options;
  const workerId = options.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_MS;
  const maxConcurrentRuns = options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT;
  const maxCatchUpRuns = options.maxCatchUpRuns ?? DEFAULT_MAX_CATCH_UP;
  const tickIntervalMs = options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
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
    const res = domainDb.db
      .prepare(
        `INSERT OR IGNORE INTO job_runs (
          run_id, job_id, scheduled_for, trigger_source, status, fencing_token
        ) VALUES (?, ?, ?, ?, 'pending', 0)`,
      )
      .run(runId, jobId, scheduledFor, triggerSource);
    if (Number(res.changes) === 0) return null;
    return domainDb.db
      .prepare("SELECT * FROM job_runs WHERE run_id = ?")
      .get(runId) as unknown as JobRunRow;
  };

  const getJobRow = (jobId: string): JobRow => {
    const row = domainDb.db.prepare("SELECT * FROM jobs WHERE job_id = ?").get(jobId) as unknown as
      | JobRow
      | undefined;
    if (!row) throw new AppError("NOT_FOUND", `Job not found: ${jobId}`);
    return row;
  };

  const claimRun = (runId: string, claimant = workerId): JobRunSummary | null => {
    return domainDb.runTransaction(() => {
      const nowMs = now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + leaseDurationMs).toISOString();
      const res = domainDb.db
        .prepare(
          `UPDATE job_runs
           SET status = 'running',
               lease_owner = ?,
               lease_expires_at = ?,
               fencing_token = fencing_token + 1,
               started_at = COALESCE(started_at, ?)
           WHERE run_id = ?
             AND (status = 'pending' OR (status = 'running' AND lease_expires_at <= ?))`,
        )
        .run(claimant, expiresIso, nowIso, runId, nowIso);
      if (Number(res.changes) === 0) return null;
      const updated = domainDb.db
        .prepare("SELECT * FROM job_runs WHERE run_id = ?")
        .get(runId) as unknown as JobRunRow;
      return rowToRun(updated);
    });
  };

  const renewLease = (runId: string, fencingToken: number, claimant = workerId): boolean => {
    const expiresIso = new Date(now() + leaseDurationMs).toISOString();
    const res = domainDb.db
      .prepare(
        `UPDATE job_runs
         SET lease_expires_at = ?
         WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND fencing_token = ?`,
      )
      .run(expiresIso, runId, claimant, fencingToken);
    return Number(res.changes) > 0;
  };

  const settleRun = (
    runId: string,
    fencingToken: number,
    status: Exclude<JobRunStatus, "pending" | "running">,
    errorMessage?: string,
  ): boolean => {
    return domainDb.runTransaction(() => {
      const nowIso = new Date(now()).toISOString();
      const run = domainDb.db.prepare("SELECT job_id FROM job_runs WHERE run_id = ?").get(runId) as
        | { job_id: string }
        | undefined;
      if (!run) return false;

      const res = domainDb.db
        .prepare(
          `UPDATE job_runs
           SET status = ?,
               error_message = ?,
               lease_owner = NULL,
               lease_expires_at = NULL,
               finished_at = ?
           WHERE run_id = ? AND status = 'running' AND fencing_token = ?`,
        )
        .run(status, errorMessage ?? null, nowIso, runId, fencingToken);
      if (Number(res.changes) === 0) return false;

      if (status === "succeeded") {
        domainDb.db
          .prepare(
            `UPDATE jobs
             SET last_success_at = ?, consecutive_failures = 0, updated_at = ?
             WHERE job_id = ?`,
          )
          .run(nowIso, nowIso, run.job_id);
      } else if (status === "failed" || status === "interrupted_unknown") {
        domainDb.db
          .prepare(
            `UPDATE jobs
             SET consecutive_failures = consecutive_failures + 1, updated_at = ?
             WHERE job_id = ?`,
          )
          .run(nowIso, run.job_id);
      }
      return true;
    });
  };

  const dispatchClaimedRun = (run: JobRunSummary, job: JobRow) => {
    const op = operations.get(job.operation_id);
    if (!op) {
      settleRun(
        run.runId,
        run.fencingToken,
        "failed",
        `Operation not registered: ${job.operation_id}`,
      );
      return;
    }

    const controller = new AbortController();
    const promise = (async () => {
      try {
        await op.execute({
          runId: run.runId,
          jobId: job.job_id,
          scheduledFor: run.scheduledFor,
          fencingToken: run.fencingToken,
          ownerActorId: job.owner_actor_id,
          grantId: job.grant_id,
          signal: controller.signal,
        });
        settleRun(run.runId, run.fencingToken, "succeeded");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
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
      const nowIso = new Date(nowMs).toISOString();
      const nextRunAt = computeInitialNextRunAt(input.trigger, nowMs);
      domainDb.db
        .prepare(
          `INSERT INTO jobs (
            job_id, operation_id, extension_id, owner_actor_id, grant_id,
            trigger_json, misfire_policy, enabled, stale_after_ms, next_run_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(job_id) DO UPDATE SET
            operation_id = excluded.operation_id,
            extension_id = excluded.extension_id,
            owner_actor_id = excluded.owner_actor_id,
            grant_id = excluded.grant_id,
            trigger_json = excluded.trigger_json,
            misfire_policy = excluded.misfire_policy,
            enabled = excluded.enabled,
            stale_after_ms = excluded.stale_after_ms,
            next_run_at = excluded.next_run_at,
            updated_at = excluded.updated_at`,
        )
        .run(
          input.jobId,
          input.operationId,
          input.extensionId ?? null,
          input.ownerActorId,
          input.grantId ?? null,
          JSON.stringify(input.trigger),
          input.misfirePolicy,
          input.enabled === false ? 0 : 1,
          input.staleAfterMs ?? 3_600_000,
          nextRunAt,
          nowIso,
        );
      return rowToJob(getJobRow(input.jobId), nowMs);
    },

    setEnabled: (jobId, enabled) => {
      getJobRow(jobId);
      const nowMs = now();
      domainDb.db
        .prepare("UPDATE jobs SET enabled = ?, updated_at = ? WHERE job_id = ?")
        .run(enabled ? 1 : 0, new Date(nowMs).toISOString(), jobId);
      return rowToJob(getJobRow(jobId), nowMs);
    },

    listJobs: () => {
      const nowMs = now();
      const rows = domainDb.db
        .prepare("SELECT * FROM jobs ORDER BY job_id ASC")
        .all() as unknown as JobRow[];
      return rows.map((row) => rowToJob(row, nowMs));
    },

    listRuns: (jobId, limit = 50) => {
      const bounded = Math.max(1, Math.min(Math.trunc(limit), 200));
      const rows = jobId
        ? (domainDb.db
            .prepare(
              "SELECT * FROM job_runs WHERE job_id = ? ORDER BY scheduled_for DESC, rowid DESC LIMIT ?",
            )
            .all(jobId, bounded) as unknown as JobRunRow[])
        : (domainDb.db
            .prepare("SELECT * FROM job_runs ORDER BY scheduled_for DESC, rowid DESC LIMIT ?")
            .all(bounded) as unknown as JobRunRow[]);
      return rows.map(rowToRun);
    },

    triggerManual: (jobId, actorId) => {
      const job = getJobRow(jobId);
      const scheduledFor = `manual:${new Date(now()).toISOString()}:${randomUUID().slice(0, 8)}`;
      const inserted = insertRunIfAbsent(job.job_id, scheduledFor, "manual");
      if (!inserted) {
        throw new AppError("CONFLICT", `Failed to enqueue manual run for job "${jobId}"`);
      }
      options.audit?.record({
        actorId,
        ownerActorId: job.owner_actor_id,
        grantId: job.grant_id ?? undefined,
        action: "scheduler.triggerManual",
        targetUri: `coco:job:${job.job_id}`,
        outcome: "ok",
        detail: { runId: inserted.run_id },
      });
      if (activeControllers.size < maxConcurrentRuns) {
        const claimed = claimRun(inserted.run_id);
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
      const nowIso = new Date(nowMs).toISOString();
      let abortedReadOnly = 0;
      let interruptedUnknown = 0;

      domainDb.runTransaction(() => {
        const dangling = domainDb.db
          .prepare(
            `SELECT r.run_id, r.job_id, j.operation_id, j.owner_actor_id
             FROM job_runs r
             JOIN jobs j ON j.job_id = r.job_id
             WHERE r.status = 'running'`,
          )
          .all() as Array<{
          run_id: string;
          job_id: string;
          operation_id: string;
          owner_actor_id: string;
        }>;

        for (const row of dangling) {
          const op = operations.get(row.operation_id);
          const isReadOnly = Boolean(op && !op.hasWrites);
          const nextStatus: JobRunStatus = isReadOnly ? "aborted" : "interrupted_unknown";
          const reason = isReadOnly
            ? "Aborted read-only run after restart"
            : "Interrupted write-capable run after restart; manual verification required";

          domainDb.db
            .prepare(
              `UPDATE job_runs
               SET status = ?, error_message = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?
               WHERE run_id = ?`,
            )
            .run(nextStatus, reason, nowIso, row.run_id);

          if (isReadOnly) {
            abortedReadOnly += 1;
          } else {
            interruptedUnknown += 1;
            domainDb.db
              .prepare(
                "UPDATE jobs SET consecutive_failures = consecutive_failures + 1, updated_at = ? WHERE job_id = ?",
              )
              .run(nowIso, row.job_id);
          }

          options.audit?.record({
            actorId: `scheduler:${row.job_id}`,
            ownerActorId: row.owner_actor_id,
            action: "scheduler.recover",
            targetUri: `coco:job:${row.job_id}`,
            outcome: isReadOnly ? "ok" : "unknown",
            detail: { runId: row.run_id, status: nextStatus },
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
    const nowIso = new Date(nowMs).toISOString();
    let enqueued = 0;

    domainDb.runTransaction(() => {
      const dueJobs = domainDb.db
        .prepare(
          "SELECT * FROM jobs WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?",
        )
        .all(nowIso) as unknown as JobRow[];

      for (const job of dueJobs) {
        const trigger = JSON.parse(job.trigger_json) as ScheduleTrigger;
        const maxSlots = job.misfire_policy === "catch_up" ? maxCatchUpRuns : 1;
        const { dueSlots, nextRunAt } = collectDueSlots(
          trigger,
          job.next_run_at ?? nowIso,
          nowMs,
          maxSlots,
        );

        let toEnqueue = dueSlots;
        if (job.misfire_policy === "skip") {
          toEnqueue = dueSlots.filter(
            (slotIso) => nowMs - Date.parse(slotIso) <= job.stale_after_ms,
          );
        } else if (job.misfire_policy === "coalesce" && dueSlots.length > 0) {
          toEnqueue = [dueSlots[dueSlots.length - 1] as string];
        }

        for (const slotIso of toEnqueue) {
          if (insertRunIfAbsent(job.job_id, slotIso, "schedule")) {
            enqueued += 1;
          }
        }

        domainDb.db
          .prepare("UPDATE jobs SET next_run_at = ?, updated_at = ? WHERE job_id = ?")
          .run(nextRunAt, nowIso, job.job_id);
      }
    });

    const availableSlots = Math.max(0, maxConcurrentRuns - activeControllers.size);
    let dispatched = 0;
    if (availableSlots > 0) {
      const pendingRows = domainDb.db
        .prepare(
          `SELECT r.run_id, r.job_id
           FROM job_runs r
           WHERE r.status = 'pending'
           ORDER BY r.scheduled_for ASC
           LIMIT ?`,
        )
        .all(availableSlots) as Array<{ run_id: string; job_id: string }>;

      for (const pending of pendingRows) {
        const claimed = claimRun(pending.run_id);
        if (!claimed) continue;
        const job = getJobRow(pending.job_id);
        dispatchClaimedRun(claimed, job);
        dispatched += 1;
      }
    }

    return { enqueued, dispatched };
  }
}
