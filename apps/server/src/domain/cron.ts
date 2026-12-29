import { Cron } from "croner";
import { DEFAULT_MAX_CRON_SCAN_SLOTS, DEFAULT_MIN_INTERVAL_MS } from "../constants.js";
import { AppError } from "../errors.js";
import type { ScheduleTrigger } from "../types/primitives.js";

export interface CompiledCron {
  readonly expr: string;
  readonly timezone: string;
  readonly job: Cron;
}

function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new AppError("BAD_REQUEST", `Invalid timezone "${timezone}"`);
  }
}

export function parseCronExpression(expr: string, timezone: string): CompiledCron {
  assertValidTimezone(timezone);
  const trimmed = expr.trim();
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    throw new AppError("BAD_REQUEST", `Cron expression must have 5 fields: "${expr}"`);
  }
  try {
    const job = new Cron(trimmed, { timezone, paused: true });
    return { expr: trimmed, timezone, job };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError("BAD_REQUEST", `Invalid cron expression "${expr}": ${message}`);
  }
}

export function computeNextCronTime(expr: string, timezone: string, afterMs: number): number {
  const compiled = parseCronExpression(expr, timezone);
  const next = compiled.job.nextRun(new Date(afterMs));
  if (!next) {
    throw new AppError("BAD_REQUEST", `Could not find next occurrence for cron "${expr}"`);
  }
  return next.getTime();
}

export function validateTrigger(trigger: ScheduleTrigger): void {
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

export function computeInitialNextRunAt(trigger: ScheduleTrigger, nowMs: number): string | null {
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

export function collectDueSlots(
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

  const compiledCron =
    trigger.type === "cron" ? parseCronExpression(trigger.expr, trigger.timezone) : null;
  const nextOccurrence = (afterMs: number): number => {
    if (trigger.type === "interval") return afterMs + trigger.everyMs;
    const next = compiledCron?.job.nextRun(new Date(afterMs));
    if (!next) {
      throw new AppError(
        "BAD_REQUEST",
        `Could not find next occurrence for cron "${trigger.expr}"`,
      );
    }
    return next.getTime();
  };

  const dueSlots: string[] = [];
  let cursorMs = firstMs;
  let scanned = 0;

  while (cursorMs <= nowMs && scanned < DEFAULT_MAX_CRON_SCAN_SLOTS) {
    dueSlots.push(new Date(cursorMs).toISOString());
    scanned += 1;
    cursorMs = nextOccurrence(cursorMs);
  }

  const nextFutureMs = cursorMs > nowMs ? cursorMs : nextOccurrence(nowMs);

  return {
    dueSlots: dueSlots.slice(-maxSlots),
    nextRunAt: new Date(nextFutureMs).toISOString(),
  };
}
