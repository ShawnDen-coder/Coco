import { AlertCircle, ChevronRight, Search, X } from "lucide-react";
import { useMemo, useRef } from "react";
import { CocoLogo } from "@/components/CocoLogo";
import { PanelEmptyState } from "@/components/PanelLayout";
import { DataTableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { JobRunSummaryDto, JobSummaryDto } from "@/lib/orpc";
import {
  formatDateTime,
  formatDurationMs,
  formatRelativeTimeZh,
  parseScheduledFor,
  RUN_STATUS_LABEL,
} from "@/lib/presentation";
import { cn } from "@/lib/utils";
import {
  countRunsByStatus,
  filterRuns,
  formatFilterSummary,
  moveTabFocus,
  RUN_STATUS_DOT_CLASS,
  RUN_STATUS_ORDER,
  RUN_STATUS_TONE,
  type RunStatusFilter,
} from "./schedules-helpers";

const ALL_JOBS_VALUE = "__all__";

export function RunQueueView({
  jobs,
  runs,
  loadingRuns,
  loadFailed,
  selectedJobId,
  statusFilter,
  query,
  nowMs,
  onSelectJobId,
  onSelectStatusFilter,
  onChangeQuery,
  onOpenRun,
  onRetryLoad,
  onResetFilters,
}: {
  jobs: JobSummaryDto[];
  runs: JobRunSummaryDto[];
  loadingRuns: boolean;
  loadFailed: boolean;
  selectedJobId: string | null;
  statusFilter: RunStatusFilter;
  query: string;
  nowMs: number;
  onSelectJobId: (jobId: string | null) => void;
  onSelectStatusFilter: (status: RunStatusFilter) => void;
  onChangeQuery: (query: string) => void;
  onOpenRun: (run: JobRunSummaryDto) => void;
  onRetryLoad: () => void;
  onResetFilters: () => void;
}) {
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const counts = useMemo(() => countRunsByStatus(runs), [runs]);
  const visibleStatusTabs = useMemo<readonly RunStatusFilter[]>(
    () => [
      "all",
      ...RUN_STATUS_ORDER.filter((status) => counts[status] > 0 || statusFilter === status),
    ],
    [counts, statusFilter],
  );
  const jobTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const job of jobs) map.set(job.jobId, job.title);
    return map;
  }, [jobs]);
  const filteredRuns = useMemo(
    () => filterRuns(runs, statusFilter, query, jobTitles),
    [runs, statusFilter, query, jobTitles],
  );
  const jobIds = useMemo(() => {
    const ids = new Set<string>();
    for (const job of jobs) ids.add(job.jobId);
    for (const run of runs) ids.add(run.jobId);
    if (selectedJobId) ids.add(selectedJobId);
    return [...ids].sort((a, b) => a.localeCompare(b));
  }, [jobs, runs, selectedJobId]);

  const activeFilterParts = useMemo(() => {
    const parts: string[] = [];
    if (selectedJobId) parts.push(`任务 “${jobTitles.get(selectedJobId) ?? selectedJobId}”`);
    if (statusFilter !== "all") parts.push(RUN_STATUS_LABEL[statusFilter]);
    if (query.trim()) parts.push(`“${query.trim()}”`);
    return parts;
  }, [selectedJobId, jobTitles, statusFilter, query]);

  const hasAnyFilter = statusFilter !== "all" || query.trim().length > 0 || selectedJobId !== null;

  return (
    <div className="flex flex-1 flex-col space-y-3">
      {/* BullMQ-style status filter tabs showing active/non-zero states */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="运行状态"
          onKeyDown={(e) => {
            if (
              moveTabFocus(
                e.key,
                visibleStatusTabs,
                statusFilter,
                onSelectStatusFilter,
                tabListRef.current,
              )
            ) {
              e.preventDefault();
            }
          }}
          className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border/70 bg-muted/30 p-0.5"
        >
          {visibleStatusTabs.map((status) => {
            const active = statusFilter === status;
            const count = counts[status];
            const label = status === "all" ? "全部" : RUN_STATUS_LABEL[status];
            const isIssue = (status === "failed" || status === "interrupted_unknown") && count > 0;
            const isAttention = status === "waiting_approval" && count > 0;
            return (
              <button
                key={status}
                type="button"
                role="tab"
                tabIndex={active ? 0 : -1}
                aria-selected={active}
                onClick={() => onSelectStatusFilter(status)}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-footnote whitespace-nowrap transition-colors cursor-pointer",
                  active
                    ? "coco-glass-active-pill font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {status !== "all" && (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      RUN_STATUS_DOT_CLASS[status],
                    )}
                    aria-hidden="true"
                  />
                )}
                <span>{label}</span>
                <span
                  className={cn(
                    "font-mono text-caption tabular-nums",
                    isIssue && "text-destructive",
                    isAttention && "text-warning-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Select
            value={selectedJobId ?? ALL_JOBS_VALUE}
            onValueChange={(value) =>
              onSelectJobId(!value || value === ALL_JOBS_VALUE ? null : String(value))
            }
          >
            <SelectTrigger size="sm" aria-label="按任务筛选" className="min-w-28">
              <SelectValue placeholder="全部任务">
                {(value: string) =>
                  !value || value === ALL_JOBS_VALUE
                    ? "全部任务"
                    : (jobTitles.get(String(value)) ?? String(value))
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_JOBS_VALUE}>全部任务</SelectItem>
              {jobIds.map((jobId) => (
                <SelectItem key={jobId} value={jobId}>
                  {jobTitles.get(jobId) ?? jobId}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => onChangeQuery(e.target.value)}
              placeholder="搜索…"
              aria-label="搜索运行记录"
              className="h-8 pr-8 pl-8 text-footnote"
            />
            {query && (
              <button
                type="button"
                onClick={() => onChangeQuery("")}
                aria-label="清除搜索"
                className="absolute top-1/2 right-1 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {loadFailed && runs.length === 0 ? (
        <PanelEmptyState
          centered
          icon={AlertCircle}
          title="加载失败"
          description="检查运行时状态后重试。"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={onRetryLoad}>
              重试
            </Button>
          }
        />
      ) : loadingRuns && runs.length === 0 ? (
        <DataTableSkeleton rows={4} />
      ) : filteredRuns.length === 0 ? (
        <PanelEmptyState
          centered={!hasAnyFilter}
          icon={hasAnyFilter ? Search : undefined}
          illustration={
            hasAnyFilter ? undefined : (
              <CocoLogo
                size={64}
                state="sleep"
                expression="drowsy"
                interactive={false}
                label="Coco 休息中"
                className="mb-3"
              />
            )
          }
          title={hasAnyFilter ? "无匹配记录" : "暂无记录"}
          description={
            hasAnyFilter
              ? `筛选（${formatFilterSummary(activeFilterParts)}）下没有结果。`
              : "任务执行后会显示在这里。"
          }
          action={
            hasAnyFilter ? (
              <Button type="button" variant="secondary" size="sm" onClick={onResetFilters}>
                清除筛选
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-1.5">
          <div className="coco-surface-card overflow-x-auto rounded-2xl" data-text-selectable>
            <table className="w-full min-w-[540px] table-auto text-left text-footnote">
              <thead className="border-b border-border/60 text-footnote text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 pl-4 font-medium whitespace-nowrap">任务</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">状态</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">时间</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">耗时</th>
                  <th className="w-full px-3 py-2 font-medium">说明</th>
                  <th className="py-2 pr-3 pl-1 font-medium whitespace-nowrap">
                    <span className="sr-only">详情</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/45 tabular-nums">
                {filteredRuns.map((run) => {
                  const parsed = parseScheduledFor(run.scheduledFor);
                  const displayIso = parsed.iso ?? run.startedAt;
                  const relText = displayIso ? formatRelativeTimeZh(displayIso, nowMs) : "—";
                  const fullTime = displayIso ? formatDateTime(displayIso) : run.scheduledFor;
                  const durationText =
                    run.status === "running"
                      ? formatDurationMs(run.startedAt, null, nowMs)
                      : formatDurationMs(run.startedAt, run.finishedAt, nowMs);

                  return (
                    <tr
                      key={run.runId}
                      onClick={() => onOpenRun(run)}
                      className="cursor-pointer transition-colors hover:bg-muted/30"
                    >
                      <td className="py-2.5 pr-3 pl-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {jobTitles.get(run.jobId) ?? run.jobId}
                          </span>
                          {run.triggerSource === "manual" && (
                            <span className="rounded bg-muted px-1 py-0.5 text-caption text-muted-foreground">
                              手动
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={RUN_STATUS_TONE[run.status]}>
                          {RUN_STATUS_LABEL[run.status]}
                        </Badge>
                      </td>
                      <td
                        className="px-3 py-2.5 whitespace-nowrap text-muted-foreground"
                        title={fullTime}
                      >
                        {relText}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono text-caption text-muted-foreground">
                        {durationText}
                      </td>
                      <td className="max-w-0 px-3 py-2.5 text-muted-foreground">
                        <span
                          className={cn(
                            "block truncate",
                            (run.status === "failed" || run.status === "interrupted_unknown") &&
                              run.errorMessage &&
                              "text-destructive/90",
                          )}
                          title={run.errorMessage ?? undefined}
                        >
                          {run.errorMessage ?? "—"}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 pl-1 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenRun(run);
                          }}
                          aria-label={`查看 ${run.runId} 详情`}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selectedJobId && (
            <p className="px-1 text-footnote text-muted-foreground tabular-nums">
              仅显示 “{jobTitles.get(selectedJobId) ?? selectedJobId}” 的最近 {runs.length} 条记录
            </p>
          )}
        </div>
      )}
    </div>
  );
}
