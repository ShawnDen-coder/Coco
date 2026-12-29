import type { ConnectorHealthDto, JobRunSummaryDto, JobSummaryDto } from "@/lib/orpc";

export const CONNECTOR_STATE_LABEL: Record<ConnectorHealthDto["state"], string> = {
  healthy: "正常",
  degraded_rate_limit: "限流降级",
  degraded_auth_required: "凭证待重授",
  circuit_open: "熔断中",
  unavailable_in_mode: "当前模式不可用",
};

export const RUN_STATUS_LABEL: Record<JobRunSummaryDto["status"], string> = {
  pending: "排队中",
  running: "运行中",
  waiting_approval: "待审批",
  succeeded: "成功",
  failed: "失败",
  aborted: "已中止",
  interrupted_unknown: "中断待核验",
};

export function riskTone(risk: string): "neutral" | "warning" | "danger" {
  if (risk === "destructive" || risk === "prod_write") return "danger";
  if (risk === "draft_write") return "warning";
  return "neutral";
}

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

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return `${diffWeek}w`;
  return new Date(ts).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}
