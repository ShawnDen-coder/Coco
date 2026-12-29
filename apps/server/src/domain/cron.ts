import { DEFAULT_MAX_CRON_SCAN_SLOTS, DEFAULT_MIN_INTERVAL_MS, MINUTE_MS } from "../constants.js";
import { AppError } from "../errors.js";
import type { ScheduleTrigger } from "../types/primitives.js";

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

export function parseCronExpression(expr: string, timezone: string): ParsedCron {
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

export function computeNextCronTime(expr: string, timezone: string, afterMs: number): number {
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
