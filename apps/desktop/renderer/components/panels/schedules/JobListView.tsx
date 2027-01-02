import { ArrowUpDown, ChevronRight, Clock, ListFilter, Plus, Search, User } from "lucide-react";
import { useMemo, useState } from "react";
import { PanelEmptyState } from "@/components/PanelLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { JobRunSummaryDto, JobSummaryDto, SessionSummary } from "@/lib/orpc";
import {
  formatDateTime,
  formatNextRunDisplay,
  formatTrigger,
  formatTriggerCompact,
} from "@/lib/presentation";
import { cn } from "@/lib/utils";
import {
  extractJobFacets,
  filterAndSortJobs,
  getJobStatusMeta,
  getLatestRunByJob,
  JOB_SORT_LABEL,
  JOB_STATUS_FILTER_LABEL,
  type JobSortKey,
  type JobStatusFilter,
} from "./schedules-helpers";

const ALL_VALUE = "__all__";
const STATUS_OPTIONS: readonly JobStatusFilter[] = [
  "all",
  "attention",
  "active",
  "paused",
  "ended",
];
const SORT_OPTIONS: readonly JobSortKey[] = ["nextRun", "name", "lastSuccess"];

const GHOST_TRIGGER_CLASS =
  "h-7 min-h-7 gap-1.5 rounded-md border-0 bg-transparent! px-2 text-footnote text-muted-foreground shadow-none! hover:bg-muted/60! hover:text-foreground";

export function JobListView({
  jobs,
  runs,
  sessions,
  query,
  busyId,
  nowMs,
  onClearQuery,
  onSelectJob,
  onToggleEnabled,
  onCreateJob,
}: {
  jobs: JobSummaryDto[];
  runs: JobRunSummaryDto[];
  sessions: SessionSummary[];
  query: string;
  busyId: string | null;
  nowMs: number;
  onClearQuery: () => void;
  onSelectJob: (jobId: string) => void;
  onToggleEnabled: (job: JobSummaryDto, nextEnabled: boolean) => void;
  onCreateJob?: () => void;
}) {
  const [ownerFilter, setOwnerFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<JobStatusFilter>("all");
  const [sortKey, setSortKey] = useState<JobSortKey>("nextRun");

  const facets = useMemo(() => extractJobFacets(jobs), [jobs]);
  const latestByJob = useMemo(() => getLatestRunByJob(runs), [runs]);
  const sessionTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) map.set(s.sessionId, s.title);
    return map;
  }, [sessions]);

  const visibleJobs = useMemo(
    () =>
      filterAndSortJobs(jobs, runs, {
        owner: ownerFilter,
        status: statusFilter,
        query,
        sort: sortKey,
      }),
    [jobs, runs, ownerFilter, statusFilter, query, sortKey],
  );

  const hasFilter = ownerFilter !== null || statusFilter !== "all" || query.trim().length > 0;

  const resetFilters = () => {
    setOwnerFilter(null);
    setStatusFilter("all");
    onClearQuery();
  };

  if (jobs.length === 0) {
    return (
      <PanelEmptyState
        icon={Clock}
        title="暂无定时任务"
        description="设置提示词与执行时间，让 Coco 自动帮你跑任务。"
        action={
          onCreateJob ? (
            <Button type="button" variant="primary" size="sm" onClick={onCreateJob}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建定时任务
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Lody-style whisper-quiet filter & sort bar aligned flush with container edges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="-ml-2 flex flex-wrap items-center gap-0.5">
          {facets.owners.length > 1 && (
            <Select
              value={ownerFilter ?? ALL_VALUE}
              onValueChange={(value) =>
                setOwnerFilter(!value || value === ALL_VALUE ? null : String(value))
              }
            >
              <SelectTrigger size="sm" aria-label="按所属者筛选" className={GHOST_TRIGGER_CLASS}>
                <User className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <SelectValue placeholder="全部">
                  {(value: string) => (!value || value === ALL_VALUE ? "全部" : String(value))}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>全部</SelectItem>
                {facets.owners.map((owner) => (
                  <SelectItem key={owner} value={owner}>
                    {owner}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select
            value={statusFilter}
            onValueChange={(value) => {
              if (value) setStatusFilter(value as JobStatusFilter);
            }}
          >
            <SelectTrigger size="sm" aria-label="按状态筛选" className={GHOST_TRIGGER_CLASS}>
              <ListFilter className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <SelectValue>{JOB_STATUS_FILTER_LABEL[statusFilter]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((status) => (
                <SelectItem key={status} value={status}>
                  {JOB_STATUS_FILTER_LABEL[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="ml-1 inline-flex h-7 items-center rounded-md px-2 text-footnote text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
            >
              清除筛选
            </button>
          )}
        </div>

        <div className="-ml-2 sm:ml-0 sm:-mr-2">
          <Select
            value={sortKey}
            onValueChange={(value) => {
              if (value) setSortKey(value as JobSortKey);
            }}
          >
            <SelectTrigger size="sm" aria-label="排序方式" className={GHOST_TRIGGER_CLASS}>
              <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <SelectValue>{JOB_SORT_LABEL[sortKey]}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {JOB_SORT_LABEL[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Flat Lody table directly on the canvas */}
      {visibleJobs.length === 0 ? (
        <PanelEmptyState
          icon={Search}
          title="无匹配任务"
          description="当前筛选条件下没有任务。"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
              清除筛选
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto" data-text-selectable>
          <table className="w-full table-auto text-left text-footnote">
            <thead className="border-b border-border/60 text-footnote text-muted-foreground">
              <tr>
                <th className="w-full py-2 pr-4 pl-0 font-medium">名称</th>
                <th className="hidden px-4 py-2 text-right font-medium whitespace-nowrap sm:table-cell">
                  下次运行
                </th>
                <th className="py-2 pr-0 pl-4 text-right font-medium whitespace-nowrap">启用</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40 tabular-nums">
              {visibleJobs.map((job) => {
                const latestRun = latestByJob.get(job.jobId);
                const statusMeta = getJobStatusMeta(job, latestRun);
                const isBusy = busyId === job.jobId;
                const targetText =
                  job.targetMode === "existing_session"
                    ? ((job.targetSessionId ? sessionTitles.get(job.targetSessionId) : undefined) ??
                      "指定对话")
                    : "每次新建对话";
                const metaParts = [
                  formatTriggerCompact(job.trigger),
                  targetText,
                  job.model?.modelId,
                ].filter(Boolean);

                const nextRunText =
                  job.trigger.type === "once" && !job.nextRunAt
                    ? "已结束"
                    : !job.enabled
                      ? "已暂停"
                      : job.nextRunAt
                        ? formatNextRunDisplay(job.nextRunAt, nowMs)
                        : "仅手动";

                return (
                  <tr
                    key={job.jobId}
                    onClick={() => onSelectJob(job.jobId)}
                    className="group cursor-pointer transition-colors hover:bg-muted/30"
                  >
                    <td className="max-w-0 py-3.5 pr-4 pl-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectJob(job.jobId);
                        }}
                        aria-label={`打开任务 ${job.title}`}
                        className="block w-full min-w-0 space-y-0.5 text-left cursor-pointer"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn("h-2 w-2 shrink-0 rounded-full", statusMeta.dotClass)}
                            title={statusMeta.label}
                            aria-hidden="true"
                          />
                          <span
                            className={cn(
                              "min-w-0 truncate text-body font-medium",
                              job.enabled ? "text-foreground" : "text-muted-foreground",
                            )}
                            title={job.title}
                          >
                            {job.title}
                          </span>
                          {statusMeta.badge && (
                            <Badge tone={statusMeta.badge.tone} className="shrink-0">
                              {statusMeta.badge.text}
                            </Badge>
                          )}
                        </div>
                        <div
                          title={
                            job.nextRunAt
                              ? `${formatTrigger(job.trigger)} · 下次 ${formatDateTime(job.nextRunAt)}`
                              : formatTrigger(job.trigger)
                          }
                          className="truncate pl-4 text-footnote text-muted-foreground"
                        >
                          {metaParts.join(" · ")}
                        </div>
                      </button>
                    </td>

                    <td
                      className={cn(
                        "hidden px-4 py-3.5 text-right whitespace-nowrap sm:table-cell",
                        job.enabled && job.nextRunAt
                          ? "text-foreground/85"
                          : "text-muted-foreground/75",
                      )}
                      title={job.nextRunAt ? formatDateTime(job.nextRunAt) : statusMeta.label}
                    >
                      {nextRunText}
                    </td>

                    <td className="py-3.5 pr-0 pl-4 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2.5">
                        {/* biome-ignore lint/a11y/noStaticElementInteractions: stops row click propagation for switch */}
                        <span
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="inline-flex items-center"
                        >
                          <Switch
                            size="sm"
                            checked={job.enabled}
                            disabled={isBusy}
                            aria-label={`${job.enabled ? "暂停" : "启用"} ${job.title}`}
                            onCheckedChange={(checked) => onToggleEnabled(job, Boolean(checked))}
                            className="dark:data-checked:bg-success/85 dark:[&_[data-slot=switch-thumb]]:data-checked:bg-white dark:data-unchecked:bg-muted-foreground/25 dark:[&_[data-slot=switch-thumb]]:data-unchecked:bg-white/75"
                          />
                        </span>
                        <ChevronRight
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/45 transition-colors group-hover:text-foreground"
                          aria-hidden="true"
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
