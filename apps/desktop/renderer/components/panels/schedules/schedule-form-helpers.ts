import type {
  JobSummaryDto,
  ScheduleDraft,
  ScheduledModelDto,
  ScheduleTargetModeDto,
} from "@/lib/orpc";
import { formatDateTime } from "@/lib/presentation";

export type TriggerKind = "scheduled" | "manual";
export type RepeatMode = "daily" | "weekly" | "interval" | "once" | "cron";
export type IntervalUnit = "minutes" | "hours";

export const WEEKDAY_OPTIONS = [
  { value: 0, label: "日", short: "周日" },
  { value: 1, label: "一", short: "周一" },
  { value: 2, label: "二", short: "周二" },
  { value: 3, label: "三", short: "周三" },
  { value: 4, label: "四", short: "周四" },
  { value: 5, label: "五", short: "周五" },
  { value: 6, label: "六", short: "周六" },
] as const;

export const REPEAT_MODE_LABEL: Record<RepeatMode, string> = {
  daily: "每天",
  weekly: "每周",
  interval: "间隔",
  once: "单次",
  cron: "Cron",
};

export const MISFIRE_OPTIONS: readonly JobSummaryDto["misfirePolicy"][] = [
  "skip",
  "coalesce",
  "catch_up",
];

export interface ScheduleFormState {
  title: string;
  prompt: string;
  model: ScheduledModelDto | null;
  targetMode: ScheduleTargetModeDto;
  targetSessionId: string;
  triggerKind: TriggerKind;
  repeatMode: RepeatMode;
  weekdays: number[];
  timeOfDay: string;
  intervalValue: string;
  intervalUnit: IntervalUnit;
  onceDateTime: string;
  cronExpr: string;
  timezone: string;
  misfirePolicy: JobSummaryDto["misfirePolicy"];
  enabled: boolean;
}

export interface ScheduleFieldError {
  field:
    | "title"
    | "prompt"
    | "targetSessionId"
    | "weekdays"
    | "timeOfDay"
    | "interval"
    | "once"
    | "cron"
    | "form";
  message: string;
}

export function getDefaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalDateTimeInput(iso: string | null | undefined, fallbackMs = Date.now()): string {
  const ts = iso ? Date.parse(iso) : Number.NaN;
  const date = new Date(Number.isFinite(ts) ? ts : fallbackMs + 3_600_000);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseWeekdayToken(token: string): number[] | null {
  const set = new Set<number>();
  for (const part of token.split(",")) {
    const trimmed = part.trim();
    if (/^[0-7]$/.test(trimmed)) {
      set.add(Number(trimmed) % 7);
      continue;
    }
    const range = /^([0-7])-([0-7])$/.exec(trimmed);
    if (!range) return null;
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (start > end) return null;
    for (let d = start; d <= end; d += 1) {
      set.add(d % 7);
    }
  }
  return set.size > 0 ? [...set].sort((a, b) => a - b) : null;
}

export function createInitialFormStateFromDraft(
  draft: ScheduleDraft,
  nowMs = Date.now(),
): ScheduleFormState {
  return createInitialFormState(
    {
      jobId: draft.jobId ?? "",
      title: draft.title,
      prompt: draft.prompt,
      model: draft.model ?? null,
      targetMode: draft.targetMode,
      targetSessionId: draft.targetSessionId ?? null,
      ownerActorId: "local-user",
      trigger: draft.trigger,
      misfirePolicy: "skip",
      enabled: draft.enabled ?? true,
      staleAfterMs: 3_600_000,
      nextRunAt: null,
      lastSuccessAt: null,
      consecutiveFailures: 0,
      isStale: false,
      updatedAt: new Date(nowMs).toISOString(),
    },
    nowMs,
  );
}

export function createInitialFormState(
  job: JobSummaryDto | null,
  nowMs = Date.now(),
): ScheduleFormState {
  const localTz = getDefaultTimezone();
  if (!job) {
    return {
      title: "",
      prompt: "",
      model: null,
      targetMode: "new_session",
      targetSessionId: "",
      triggerKind: "scheduled",
      repeatMode: "weekly",
      weekdays: [1, 3, 5],
      timeOfDay: "09:00",
      intervalValue: "30",
      intervalUnit: "minutes",
      onceDateTime: toLocalDateTimeInput(null, nowMs),
      cronExpr: "0 9 * * 1,3,5",
      timezone: localTz,
      misfirePolicy: "skip",
      enabled: true,
    };
  }

  const base: ScheduleFormState = {
    title: job.title,
    prompt: job.prompt,
    model: job.model,
    targetMode: job.targetMode,
    targetSessionId: job.targetSessionId ?? "",
    triggerKind: job.trigger.type === "manual" ? "manual" : "scheduled",
    repeatMode: "cron",
    weekdays: [1, 3, 5],
    timeOfDay: "09:00",
    intervalValue: "30",
    intervalUnit: "minutes",
    onceDateTime: toLocalDateTimeInput(null, nowMs),
    cronExpr: "0 9 * * 1,3,5",
    timezone: localTz,
    misfirePolicy: job.misfirePolicy,
    enabled: job.enabled,
  };

  if (job.trigger.type === "manual") {
    return { ...base, repeatMode: "weekly" };
  }
  if (job.trigger.type === "once") {
    return {
      ...base,
      repeatMode: "once",
      onceDateTime: toLocalDateTimeInput(job.trigger.runAt, nowMs),
    };
  }
  if (job.trigger.type === "interval") {
    const minutes = Math.max(1, Math.round(job.trigger.everyMs / 60_000));
    if (minutes % 60 === 0) {
      return {
        ...base,
        repeatMode: "interval",
        intervalValue: String(minutes / 60),
        intervalUnit: "hours",
      };
    }
    return {
      ...base,
      repeatMode: "interval",
      intervalValue: String(minutes),
      intervalUnit: "minutes",
    };
  }

  const trimmed = job.trigger.expr.trim();
  const fields = trimmed.split(/\s+/);
  const [min, hour, dom, mon, dow] = fields;
  const tz = job.trigger.timezone || localTz;
  if (
    fields.length === 5 &&
    min !== undefined &&
    hour !== undefined &&
    /^\d{1,2}$/.test(min) &&
    /^\d{1,2}$/.test(hour) &&
    dom === "*" &&
    mon === "*" &&
    dow !== undefined
  ) {
    const minNum = Number(min);
    const hourNum = Number(hour);
    if (minNum >= 0 && minNum <= 59 && hourNum >= 0 && hourNum <= 23) {
      const timeOfDay = `${pad2(hourNum)}:${pad2(minNum)}`;
      if (dow === "*") {
        return { ...base, repeatMode: "daily", timeOfDay, cronExpr: trimmed, timezone: tz };
      }
      const days = parseWeekdayToken(dow);
      if (days) {
        return {
          ...base,
          repeatMode: "weekly",
          weekdays: days,
          timeOfDay,
          cronExpr: trimmed,
          timezone: tz,
        };
      }
    }
  }

  return {
    ...base,
    repeatMode: "cron",
    cronExpr: trimmed,
    timezone: tz,
  };
}

function parseTimeOfDay(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function formToTrigger(
  form: ScheduleFormState,
): { ok: true; trigger: JobSummaryDto["trigger"] } | { ok: false; error: ScheduleFieldError } {
  if (form.triggerKind === "manual") {
    return { ok: true, trigger: { type: "manual" } };
  }

  const timezone = form.timezone.trim() || getDefaultTimezone();

  if (form.repeatMode === "daily") {
    const parsed = parseTimeOfDay(form.timeOfDay);
    if (!parsed) {
      return { ok: false, error: { field: "timeOfDay", message: "请选择有效时间" } };
    }
    return {
      ok: true,
      trigger: { type: "cron", expr: `${parsed.minute} ${parsed.hour} * * *`, timezone },
    };
  }

  if (form.repeatMode === "weekly") {
    if (form.weekdays.length === 0) {
      return { ok: false, error: { field: "weekdays", message: "至少选择一天" } };
    }
    const parsed = parseTimeOfDay(form.timeOfDay);
    if (!parsed) {
      return { ok: false, error: { field: "timeOfDay", message: "请选择有效时间" } };
    }
    const sorted = [...new Set(form.weekdays)].sort((a, b) => a - b);
    return {
      ok: true,
      trigger: {
        type: "cron",
        expr: `${parsed.minute} ${parsed.hour} * * ${sorted.join(",")}`,
        timezone,
      },
    };
  }

  if (form.repeatMode === "interval") {
    const n = Number(form.intervalValue);
    if (!Number.isFinite(n) || n < 1 || !Number.isInteger(n)) {
      return { ok: false, error: { field: "interval", message: "请输入大于等于 1 的整数" } };
    }
    const unitMs = form.intervalUnit === "hours" ? 3_600_000 : 60_000;
    return {
      ok: true,
      trigger: { type: "interval", everyMs: n * unitMs },
    };
  }

  if (form.repeatMode === "once") {
    const ts = Date.parse(form.onceDateTime);
    if (!Number.isFinite(ts)) {
      return { ok: false, error: { field: "once", message: "请选择有效日期时间" } };
    }
    return {
      ok: true,
      trigger: { type: "once", runAt: new Date(ts).toISOString() },
    };
  }

  const expr = form.cronExpr.trim();
  if (expr.split(/\s+/).length !== 5) {
    return { ok: false, error: { field: "cron", message: "请输入 5 段 Cron 表达式" } };
  }
  return {
    ok: true,
    trigger: { type: "cron", expr, timezone },
  };
}

const SHORT_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatShortWeekdayTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const date = new Date(ts);
  const weekday = SHORT_WEEKDAYS[date.getDay()] ?? "";
  return `${weekday} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function buildNextRunPreview(
  form: ScheduleFormState,
  nowMs = Date.now(),
): { summary: string; note?: string } | null {
  if (form.triggerKind === "manual") return null;

  if (form.repeatMode === "daily") {
    const parsed = parseTimeOfDay(form.timeOfDay);
    if (!parsed) return null;
    const t = `${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
    return { summary: `每天 ${t}`, note: form.timezone.trim() || getDefaultTimezone() };
  }

  if (form.repeatMode === "weekly") {
    if (form.weekdays.length === 0) return { summary: "请选择运行日" };
    const parsed = parseTimeOfDay(form.timeOfDay);
    if (!parsed) return null;
    const t = `${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
    const ordered = [...new Set(form.weekdays)].sort((a, b) => {
      const rank = (d: number) => (d === 0 ? 7 : d);
      return rank(a) - rank(b);
    });
    const labels = ordered.slice(0, 3).map((d) => `${SHORT_WEEKDAYS[d] ?? ""} ${t}`);
    const rest = ordered.length > 3 ? ` 等 ${ordered.length} 天` : "";
    return {
      summary: `${labels.join(" · ")}${rest}`,
      note: form.timezone.trim() || getDefaultTimezone(),
    };
  }

  if (form.repeatMode === "interval") {
    const n = Number(form.intervalValue);
    if (!Number.isFinite(n) || n < 1 || !Number.isInteger(n)) return null;
    const unitMs = form.intervalUnit === "hours" ? 3_600_000 : 60_000;
    const stepMs = n * unitMs;
    const times = [1, 2, 3].map((idx) =>
      formatShortWeekdayTime(new Date(nowMs + idx * stepMs).toISOString()),
    );
    return { summary: times.join(" · ") };
  }

  if (form.repeatMode === "once") {
    const ts = Date.parse(form.onceDateTime);
    if (!Number.isFinite(ts)) return null;
    return { summary: formatDateTime(new Date(ts).toISOString(), false) };
  }

  const expr = form.cronExpr.trim();
  if (!expr) return null;
  return { summary: expr, note: form.timezone.trim() || getDefaultTimezone() };
}
