import type { JobRunSummaryDto, JobSummaryDto } from "@/lib/orpc";
import { RUN_STATUS_LABEL } from "@/lib/presentation";

export type SchedulePanelTab = "jobs" | "runs";
export type RunStatusFilter = "all" | JobRunSummaryDto["status"];
export type LodyJobGroupKey = "attention" | "active" | "paused" | "ended";
export type JobStatusFilter = "all" | LodyJobGroupKey;
export type JobSortKey = "nextRun" | "name" | "lastSuccess";

export const JOB_STATUS_FILTER_LABEL: Record<JobStatusFilter, string> = {
  all: "全部状态",
  attention: "需关注",
  active: "已启用",
  paused: "已暂停",
  ended: "已结束",
};

export const JOB_SORT_LABEL: Record<JobSortKey, string> = {
  nextRun: "下次运行时间",
  name: "名称",
  lastSuccess: "最近成功",
};

export const RUN_STATUS_ORDER: readonly JobRunSummaryDto["status"][] = [
  "waiting_approval",
  "running",
  "pending",
  "failed",
  "interrupted_unknown",
  "succeeded",
  "aborted",
] as const;

export const RUN_STATUS_TONE: Record<
  JobRunSummaryDto["status"],
  "neutral" | "info" | "warning" | "danger" | "success"
> = {
  waiting_approval: "warning",
  running: "info",
  pending: "neutral",
  failed: "danger",
  interrupted_unknown: "danger",
  succeeded: "success",
  aborted: "neutral",
};

export const RUN_STATUS_DOT_CLASS: Record<JobRunSummaryDto["status"], string> = {
  waiting_approval: "bg-warning",
  running: "bg-foreground/75 ring-1 ring-foreground/25 animate-pulse",
  pending: "bg-muted-foreground/50",
  failed: "bg-destructive",
  interrupted_unknown: "bg-destructive",
  succeeded: "bg-success",
  aborted: "bg-muted-foreground/35",
};

export function getLatestRunByJob(runs: JobRunSummaryDto[]): Map<string, JobRunSummaryDto> {
  const map = new Map<string, JobRunSummaryDto>();
  for (const run of runs) {
    if (!map.has(run.jobId)) {
      map.set(run.jobId, run);
    }
  }
  return map;
}

export function getJobIssueIds(runs: JobRunSummaryDto[]): Set<string> {
  const ids = new Set<string>();
  for (const run of runs) {
    if (run.status === "waiting_approval" || run.status === "interrupted_unknown") {
      ids.add(run.jobId);
    }
  }
  return ids;
}

export function getJobGroupKey(job: JobSummaryDto, hasActiveRunIssue: boolean): LodyJobGroupKey {
  if (job.consecutiveFailures > 0 || job.isStale || hasActiveRunIssue) {
    return "attention";
  }
  if (job.trigger.type === "once" && !job.nextRunAt) {
    return "ended";
  }
  return job.enabled ? "active" : "paused";
}

export function extractJobFacets(jobs: JobSummaryDto[]): {
  owners: string[];
} {
  const owners = new Set<string>();
  for (const job of jobs) {
    if (job.ownerActorId) owners.add(job.ownerActorId);
  }
  return {
    owners: [...owners].sort((a, b) => a.localeCompare(b)),
  };
}

export function filterAndSortJobs(
  jobs: JobSummaryDto[],
  runs: JobRunSummaryDto[],
  opts: {
    owner: string | null;
    status: JobStatusFilter;
    query: string;
    sort: JobSortKey;
  },
): JobSummaryDto[] {
  const q = opts.query.trim().toLowerCase();
  const issueJobIds = getJobIssueIds(runs);

  const filtered = jobs.filter((job) => {
    if (opts.owner && job.ownerActorId !== opts.owner) return false;
    if (opts.status !== "all") {
      const key = getJobGroupKey(job, issueJobIds.has(job.jobId));
      if (key !== opts.status) return false;
    }
    if (!q) return true;
    return (
      job.title.toLowerCase().includes(q) ||
      job.prompt.toLowerCase().includes(q) ||
      job.jobId.toLowerCase().includes(q) ||
      job.ownerActorId.toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (opts.sort === "name") return a.title.localeCompare(b.title);
    if (opts.sort === "lastSuccess") {
      const ta = a.lastSuccessAt ? Date.parse(a.lastSuccessAt) : -1;
      const tb = b.lastSuccessAt ? Date.parse(b.lastSuccessAt) : -1;
      if (ta !== tb) return tb - ta;
      return a.title.localeCompare(b.title);
    }
    const ta = a.enabled && a.nextRunAt ? Date.parse(a.nextRunAt) : Number.POSITIVE_INFINITY;
    const tb = b.enabled && b.nextRunAt ? Date.parse(b.nextRunAt) : Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    return a.title.localeCompare(b.title);
  });
  return sorted;
}

export function getJobStatusMeta(
  job: JobSummaryDto,
  latestRun?: JobRunSummaryDto,
): {
  dotClass: string;
  label: string;
  badge?: { text: string; tone: "warning" | "danger" | "neutral" };
} {
  if (job.consecutiveFailures > 0) {
    return {
      dotClass: "bg-destructive",
      label: `连续失败 ${job.consecutiveFailures} 次`,
      badge: { text: `失败 ${job.consecutiveFailures}`, tone: "danger" },
    };
  }
  if (latestRun?.status === "interrupted_unknown") {
    return {
      dotClass: "bg-destructive",
      label: "中断待核验",
      badge: { text: "待核验", tone: "danger" },
    };
  }
  if (latestRun?.status === "waiting_approval") {
    return {
      dotClass: "bg-warning",
      label: "待审批",
      badge: { text: "待审批", tone: "warning" },
    };
  }
  if (job.trigger.type === "once" && !job.nextRunAt) {
    return { dotClass: "bg-muted-foreground/40", label: "已结束" };
  }
  if (!job.enabled) {
    return { dotClass: "bg-muted-foreground/40", label: "已暂停" };
  }
  return { dotClass: "bg-success", label: "运行正常" };
}

export function countRunsByStatus(runs: JobRunSummaryDto[]): Record<RunStatusFilter, number> {
  const counts: Record<RunStatusFilter, number> = {
    all: runs.length,
    waiting_approval: 0,
    running: 0,
    pending: 0,
    failed: 0,
    interrupted_unknown: 0,
    succeeded: 0,
    aborted: 0,
  };
  for (const run of runs) {
    counts[run.status] += 1;
  }
  return counts;
}

export function filterRuns(
  runs: JobRunSummaryDto[],
  statusFilter: RunStatusFilter,
  query: string,
  jobTitles?: ReadonlyMap<string, string>,
): JobRunSummaryDto[] {
  const q = query.trim().toLowerCase();
  return runs.filter((run) => {
    if (statusFilter !== "all" && run.status !== statusFilter) return false;
    if (!q) return true;
    const title = jobTitles?.get(run.jobId) ?? "";
    return (
      title.toLowerCase().includes(q) ||
      run.jobId.toLowerCase().includes(q) ||
      run.runId.toLowerCase().includes(q) ||
      (run.errorMessage?.toLowerCase().includes(q) ?? false) ||
      RUN_STATUS_LABEL[run.status].toLowerCase().includes(q)
    );
  });
}

export function formatFilterSummary(parts: string[]): string {
  return parts.join("、");
}

/** Handles ArrowLeft/ArrowRight/Home/End keyboard navigation across WAI-ARIA tabs. */
export function moveTabFocus<T extends string>(
  key: string,
  items: readonly T[],
  current: T,
  onSelect: (next: T) => void,
  container: HTMLElement | null,
): boolean {
  const index = items.indexOf(current);
  if (index === -1) return false;
  let nextIndex = -1;
  if (key === "ArrowRight") nextIndex = (index + 1) % items.length;
  else if (key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
  else if (key === "Home") nextIndex = 0;
  else if (key === "End") nextIndex = items.length - 1;
  if (nextIndex === -1) return false;
  const nextValue = items[nextIndex];
  if (nextValue === undefined) return false;
  onSelect(nextValue);
  const tabs = container?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  tabs?.[nextIndex]?.focus();
  return true;
}
