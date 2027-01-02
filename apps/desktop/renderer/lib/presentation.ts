import type { JobRunSummaryDto, JobSummaryDto } from "@/lib/orpc";

export const RUN_STATUS_LABEL: Record<JobRunSummaryDto["status"], string> = {
  pending: "排队中",
  running: "运行中",
  waiting_approval: "待审批",
  succeeded: "成功",
  failed: "失败",
  aborted: "已中止",
  interrupted_unknown: "中断待核验",
};

export const MISFIRE_POLICY_LABEL: Record<JobSummaryDto["misfirePolicy"], string> = {
  skip: "跳过过期",
  coalesce: "合并为一次",
  catch_up: "补跑错失",
};

export const TRIGGER_SOURCE_LABEL: Record<JobRunSummaryDto["triggerSource"], string> = {
  schedule: "计划",
  manual: "手动",
};

export function formatTrigger(trigger: JobSummaryDto["trigger"]): string {
  switch (trigger.type) {
    case "manual":
      return "仅手动";
    case "once":
      return `单次 · ${trigger.runAt}`;
    case "interval":
      return `间隔 · ${Math.round(trigger.everyMs / 1000)}s`;
    case "cron":
      return `Cron · ${trigger.expr} (${trigger.timezone})`;
  }
}

export function formatTriggerCompact(trigger: JobSummaryDto["trigger"]): string {
  switch (trigger.type) {
    case "manual":
      return "仅手动";
    case "once":
      return `单次 · ${formatDateTime(trigger.runAt, false)}`;
    case "interval": {
      const totalSec = Math.max(1, Math.round(trigger.everyMs / 1000));
      if (totalSec % 86_400 === 0) return `每 ${totalSec / 86_400} 天`;
      if (totalSec % 3_600 === 0) return `每 ${totalSec / 3_600} 小时`;
      if (totalSec % 60 === 0) return `每 ${totalSec / 60} 分钟`;
      return `每 ${totalSec} 秒`;
    }
    case "cron":
      return `Cron · ${trigger.expr}`;
  }
}

export function parseScheduledFor(scheduledFor: string): {
  kind: "manual" | "schedule";
  iso: string | null;
  raw: string;
} {
  if (scheduledFor.startsWith("manual:")) {
    const match =
      /^manual:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))/.exec(
        scheduledFor,
      );
    const candidate = match?.[1] ?? null;
    if (candidate && Number.isFinite(Date.parse(candidate))) {
      return { kind: "manual", iso: candidate, raw: scheduledFor };
    }
    return { kind: "manual", iso: null, raw: scheduledFor };
  }
  return {
    kind: "schedule",
    iso: Number.isFinite(Date.parse(scheduledFor)) ? scheduledFor : null,
    raw: scheduledFor,
  };
}

export function formatDateTime(iso: string | null | undefined, withSeconds = true): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(new Date(ts));
}

export function formatTimeOnly(ts: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

/**
 * Compact clock label for chat messages: `HH:mm` on the current day,
 * `MM/DD HH:mm` earlier this year, and `YYYY/MM/DD HH:mm` in other years.
 */
export function formatMessageTimestamp(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const target = new Date(ts);
  const now = new Date(nowMs);
  const hhmm = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(target);
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return hhmm;
  const monthDay = `${String(target.getMonth() + 1).padStart(2, "0")}/${String(target.getDate()).padStart(2, "0")}`;
  if (target.getFullYear() === now.getFullYear()) return `${monthDay} ${hhmm}`;
  return `${target.getFullYear()}/${monthDay} ${hhmm}`;
}

export function formatMessageFullTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

export function formatDurationMs(
  startedAt: string | null | undefined,
  finishedAt: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!startedAt) return "—";
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return "—";
  const endMs = finishedAt ? Date.parse(finishedAt) : nowMs;
  if (!Number.isFinite(endMs)) return "—";
  const diffMs = Math.max(0, endMs - startMs);
  if (diffMs < 1_000) return `${diffMs}ms`;
  const totalSec = diffMs / 1_000;
  if (totalSec < 60) return `${totalSec.toFixed(totalSec < 10 ? 1 : 0)}s`;
  const min = Math.floor(totalSec / 60);
  const sec = Math.floor(totalSec % 60);
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const deltaSec = Math.floor((nowMs - ts) / 1000);
  if (deltaSec < 0) {
    const aheadSec = Math.abs(deltaSec);
    if (aheadSec < 60) return `${aheadSec} 秒后`;
    const aheadMin = Math.floor(aheadSec / 60);
    if (aheadMin < 60) return `${aheadMin} 分钟后`;
    const aheadHr = Math.floor(aheadMin / 60);
    if (aheadHr < 24) return `${aheadHr} 小时后`;
    const aheadDay = Math.floor(aheadHr / 24);
    return `${aheadDay} 天后`;
  }
  if (deltaSec < 60) return "刚刚";
  const diffMin = Math.floor(deltaSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return `${diffWeek}w`;
  return new Date(ts).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function formatRelativeTimeZh(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const deltaSec = Math.floor((nowMs - ts) / 1000);
  const absSec = Math.abs(deltaSec);
  const suffix = deltaSec < 0 ? "后" : "前";
  if (absSec < 60) return deltaSec < 0 ? `${Math.max(1, absSec)} 秒后` : "刚刚";
  const min = Math.floor(absSec / 60);
  if (min < 60) return `${min} 分钟${suffix}`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时${suffix}`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day} 天${suffix}`;
  return new Date(ts).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function formatNextRunDisplay(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const aheadSec = Math.floor((ts - nowMs) / 1000);
  if (aheadSec > 0 && aheadSec < 60) return `${aheadSec} 秒后`;
  if (aheadSec >= 60 && aheadSec < 3_600) return `${Math.floor(aheadSec / 60)} 分钟后`;
  const target = new Date(ts);
  const now = new Date(nowMs);
  const hhmm = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(target);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfTarget - startOfToday) / 86_400_000);
  if (dayDiff === 0) return `今天 ${hhmm}`;
  if (dayDiff === 1) return `明天 ${hhmm}`;
  return `${String(target.getMonth() + 1).padStart(2, "0")}/${String(target.getDate()).padStart(2, "0")} ${hhmm}`;
}
