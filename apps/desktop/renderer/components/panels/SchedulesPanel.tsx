import { AlertCircle, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelEmptyState, PanelShell } from "@/components/PanelLayout";
import { SchedulesPanelSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_RUN_HISTORY_LIMIT } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import {
  type JobRunSummaryDto,
  type JobSummaryDto,
  type ModelInfo,
  orpc,
  type ScheduledModelDto,
  type ScheduleTargetModeDto,
  type SessionSummary,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { JobListView } from "./schedules/JobListView";
import { RunDetailDialog } from "./schedules/RunDetailDialog";
import { RunQueueView } from "./schedules/RunQueueView";
import { ScheduleDialog } from "./schedules/ScheduleDialog";
import {
  moveTabFocus,
  type RunStatusFilter,
  type SchedulePanelTab,
} from "./schedules/schedules-helpers";

const PRIMARY_TABS: readonly SchedulePanelTab[] = ["jobs", "runs"];

type ScheduleDialogState = { mode: "create" } | { mode: "edit"; jobId: string } | null;

export function SchedulesPanel({
  sessions: sessionsProp,
  models: modelsProp,
  onOpenSession,
  onManageProviders,
}: {
  sessions?: SessionSummary[];
  models?: ModelInfo[];
  onOpenSession?: (sessionId: string) => Promise<void> | void;
  onManageProviders?: () => void;
} = {}) {
  const [jobs, setJobs] = useState<JobSummaryDto[]>([]);
  const [fallbackSessions, setFallbackSessions] = useState<SessionSummary[]>([]);
  const [fallbackModels, setFallbackModels] = useState<ModelInfo[]>([]);
  const [allRuns, setAllRuns] = useState<JobRunSummaryDto[]>([]);
  const [scopedRuns, setScopedRuns] = useState<JobRunSummaryDto[] | null>(null);
  const [activeTab, setActiveTab] = useState<SchedulePanelTab>("jobs");
  const [dialogState, setDialogState] = useState<ScheduleDialogState>(null);
  const [jobQuery, setJobQuery] = useState("");
  const [selectedJobFilter, setSelectedJobFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RunStatusFilter>("all");
  const [runQuery, setRunQuery] = useState("");
  const [selectedRun, setSelectedRun] = useState<JobRunSummaryDto | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState("");

  const [initialLoading, setInitialLoading] = useState(true);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const [scopedFailed, setScopedFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingScopedRuns, setLoadingScopedRuns] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const overviewReqRef = useRef(0);
  const scopedReqRef = useRef(0);
  const primaryTabListRef = useRef<HTMLDivElement | null>(null);
  const editingJobId = dialogState?.mode === "edit" ? dialogState.jobId : null;
  const scopedJobId = editingJobId ?? selectedJobFilter;
  const scopedJobIdRef = useRef<string | null>(null);
  scopedJobIdRef.current = scopedJobId;

  const sessions = sessionsProp ?? fallbackSessions;
  const models = modelsProp ?? fallbackModels;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchOverview = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      const reqId = ++overviewReqRef.current;
      if (!silent) {
        setRefreshing(true);
        setError(null);
      }
      try {
        const [nextJobs, nextRuns, nextSessions, nextModels] = await Promise.all([
          orpc.scheduler.listJobs(),
          orpc.scheduler.listRuns({ limit: DEFAULT_RUN_HISTORY_LIMIT }),
          sessionsProp ? Promise.resolve(null) : orpc.session.list().catch(() => null),
          modelsProp ? Promise.resolve(null) : orpc.model.list().catch(() => null),
        ]);
        if (!mountedRef.current || reqId !== overviewReqRef.current) return;
        setJobs(nextJobs);
        setAllRuns(nextRuns);
        if (nextSessions) setFallbackSessions(nextSessions);
        if (nextModels) setFallbackModels(nextModels);
        setOverviewFailed(false);
        setNowMs(Date.now());
        if (silent) setError(null);
        setAnnouncement(`已更新：${nextJobs.length} 个任务，${nextRuns.length} 条记录`);
        setSelectedRun((current) => {
          if (!current) return null;
          return nextRuns.find((run) => run.runId === current.runId) ?? current;
        });
      } catch (err) {
        if (!mountedRef.current || reqId !== overviewReqRef.current) return;
        setError(getErrorMessage(err, "加载定时任务失败"));
        setOverviewFailed(true);
      } finally {
        if (mountedRef.current && reqId === overviewReqRef.current) {
          setInitialLoading(false);
          setRefreshing(false);
        }
      }
    },
    [sessionsProp, modelsProp],
  );

  const fetchScopedRuns = useCallback(async (jobId: string) => {
    const reqId = ++scopedReqRef.current;
    setLoadingScopedRuns(true);
    setScopedFailed(false);
    try {
      const nextRuns = await orpc.scheduler.listRuns({
        jobId,
        limit: DEFAULT_RUN_HISTORY_LIMIT,
      });
      if (!mountedRef.current || reqId !== scopedReqRef.current) return;
      if (scopedJobIdRef.current !== jobId) return;
      setScopedRuns(nextRuns);
      setScopedFailed(false);
      setSelectedRun((current) => {
        if (!current) return null;
        return nextRuns.find((run) => run.runId === current.runId) ?? current;
      });
    } catch (err) {
      if (!mountedRef.current || reqId !== scopedReqRef.current) return;
      setScopedFailed(true);
      setError(getErrorMessage(err, "加载运行记录失败"));
    } finally {
      if (mountedRef.current && reqId === scopedReqRef.current) {
        setLoadingScopedRuns(false);
      }
    }
  }, []);

  const refreshAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      const jobId = scopedJobIdRef.current;
      await Promise.all([fetchOverview(opts), jobId ? fetchScopedRuns(jobId) : Promise.resolve()]);
    },
    [fetchOverview, fetchScopedRuns],
  );

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    if (!scopedJobId) {
      scopedReqRef.current += 1;
      setScopedRuns(null);
      setScopedFailed(false);
      setLoadingScopedRuns(false);
      return;
    }
    void fetchScopedRuns(scopedJobId);
  }, [scopedJobId, fetchScopedRuns]);

  const handleToggleEnabled = useCallback(
    async (job: JobSummaryDto, nextEnabled: boolean) => {
      setBusyId(job.jobId);
      setError(null);
      setAnnouncement(`${nextEnabled ? "正在启用" : "正在暂停"}任务 ${job.title}`);
      try {
        await orpc.scheduler.setEnabled({ jobId: job.jobId, enabled: nextEnabled });
        await refreshAll({ silent: true });
        if (mountedRef.current) {
          setAnnouncement(`任务 ${job.title} ${nextEnabled ? "已启用" : "已暂停"}`);
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(getErrorMessage(err, "更新任务状态失败"));
        }
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [refreshAll],
  );

  const handleTrigger = useCallback(
    async (jobId: string, fromDialog = false): Promise<boolean> => {
      setBusyId(jobId);
      if (fromDialog) setDialogError(null);
      else setError(null);
      setAnnouncement(`正在触发任务 ${jobId}`);
      try {
        await orpc.scheduler.triggerManual({ jobId });
        await refreshAll({ silent: true });
        if (mountedRef.current) setAnnouncement(`已触发任务 ${jobId}`);
        return true;
      } catch (err) {
        if (mountedRef.current) {
          const msg = getErrorMessage(err, "手动触发任务失败");
          if (fromDialog) setDialogError(msg);
          else setError(msg);
        }
        return false;
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [refreshAll],
  );

  const handleRerunFromDialog = useCallback(
    async (jobId: string) => {
      const ok = await handleTrigger(jobId, true);
      if (ok && mountedRef.current) {
        setDialogError(null);
        setSelectedRun(null);
      }
    },
    [handleTrigger],
  );

  const handleSaveJob = useCallback(
    async (input: {
      jobId?: string;
      title: string;
      prompt: string;
      model: ScheduledModelDto | null;
      targetMode: ScheduleTargetModeDto;
      targetSessionId: string | null;
      trigger: JobSummaryDto["trigger"];
      misfirePolicy: JobSummaryDto["misfirePolicy"];
      enabled: boolean;
    }) => {
      await orpc.scheduler.upsertJob(input);
      await refreshAll({ silent: true });
      if (mountedRef.current) {
        setAnnouncement(`已保存任务 ${input.title}`);
        setDialogState(null);
      }
    },
    [refreshAll],
  );

  const handleDeleteJob = useCallback(
    async (jobId: string) => {
      await orpc.scheduler.deleteJob({ jobId });
      await refreshAll({ silent: true });
      if (mountedRef.current) {
        setAnnouncement(`已删除任务 ${jobId}`);
        setDialogState((curr) => (curr?.mode === "edit" && curr.jobId === jobId ? null : curr));
        setSelectedJobFilter((curr) => (curr === jobId ? null : curr));
        setSelectedRun((curr) => (curr?.jobId === jobId ? null : curr));
      }
    },
    [refreshAll],
  );

  const handleOpenJob = useCallback((jobId: string) => {
    setDialogState({ mode: "edit", jobId });
  }, []);

  const handleOpenCreate = useCallback(() => {
    setDialogState({ mode: "create" });
  }, []);

  const handleOpenRunSession = useCallback(
    (sessionId: string) => {
      setDialogState(null);
      setSelectedRun(null);
      if (onOpenSession) {
        void onOpenSession(sessionId);
      }
    },
    [onOpenSession],
  );

  const editingJob = useMemo(
    () => (editingJobId ? (jobs.find((job) => job.jobId === editingJobId) ?? null) : null),
    [jobs, editingJobId],
  );

  const jobTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const job of jobs) map.set(job.jobId, job.title);
    return map;
  }, [jobs]);

  const issueCount = useMemo(
    () =>
      allRuns.filter((run) => run.status === "failed" || run.status === "interrupted_unknown")
        .length,
    [allRuns],
  );

  const visibleQueueRuns = selectedJobFilter ? (scopedRuns ?? []) : allRuns;
  const isInitialFailure = overviewFailed && jobs.length === 0 && allRuns.length === 0;
  const showHeaderSearch = !initialLoading && !isInitialFailure && activeTab === "jobs";

  const headerActions = (
    <div className="flex items-center gap-2">
      {showHeaderSearch && jobs.length > 0 && (
        <div className="relative w-32 sm:w-44">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={jobQuery}
            onChange={(e) => setJobQuery(e.target.value)}
            placeholder="搜索任务"
            aria-label="筛选任务"
            className="h-7 pr-7 pl-8 text-footnote"
          />
          {jobQuery && (
            <button
              type="button"
              onClick={() => setJobQuery("")}
              aria-label="清除搜索"
              className="absolute top-1/2 right-0.5 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {!initialLoading && !isInitialFailure && (
        <Button
          type="button"
          variant="primary"
          size="icon-sm"
          onClick={handleOpenCreate}
          aria-label="新建定时任务"
          title="新建定时任务"
          className="h-7 w-7 shrink-0 rounded-md"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );

  const headerTitle = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <h1 className="text-title font-semibold text-foreground">定时任务</h1>
      {!initialLoading && !isInitialFailure && (
        <div
          ref={primaryTabListRef}
          role="tablist"
          aria-label="定时任务视图"
          onKeyDown={(e) => {
            if (
              moveTabFocus(e.key, PRIMARY_TABS, activeTab, setActiveTab, primaryTabListRef.current)
            ) {
              e.preventDefault();
            }
          }}
          className="inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/30 p-0.5"
        >
          <PrimaryTab
            active={activeTab === "jobs"}
            label="任务"
            count={jobs.length}
            onClick={() => setActiveTab("jobs")}
          />
          <PrimaryTab
            active={activeTab === "runs"}
            label="运行记录"
            count={allRuns.length}
            alertCount={issueCount}
            onClick={() => setActiveTab("runs")}
          />
        </div>
      )}
    </div>
  );

  return (
    <PanelShell
      title="定时任务"
      titleNode={headerTitle}
      loading={initialLoading || refreshing}
      onRefresh={() => void refreshAll()}
      error={isInitialFailure ? null : error}
      actions={headerActions}
    >
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>

      {initialLoading ? (
        <SchedulesPanelSkeleton />
      ) : isInitialFailure ? (
        <PanelEmptyState
          icon={AlertCircle}
          title="加载失败"
          description={error ?? "检查运行时状态后重试。"}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => void refreshAll()}>
              重试
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {activeTab === "jobs" ? (
            <JobListView
              jobs={jobs}
              runs={allRuns}
              sessions={sessions}
              query={jobQuery}
              busyId={busyId}
              nowMs={nowMs}
              onClearQuery={() => setJobQuery("")}
              onSelectJob={handleOpenJob}
              onToggleEnabled={(job, nextEnabled) => void handleToggleEnabled(job, nextEnabled)}
              onCreateJob={handleOpenCreate}
            />
          ) : (
            <RunQueueView
              jobs={jobs}
              runs={visibleQueueRuns}
              loadingRuns={loadingScopedRuns}
              loadFailed={selectedJobFilter ? scopedFailed : overviewFailed}
              selectedJobId={selectedJobFilter}
              statusFilter={statusFilter}
              query={runQuery}
              nowMs={nowMs}
              onSelectJobId={setSelectedJobFilter}
              onSelectStatusFilter={setStatusFilter}
              onChangeQuery={setRunQuery}
              onOpenRun={setSelectedRun}
              onRetryLoad={() => void refreshAll()}
              onResetFilters={() => {
                setSelectedJobFilter(null);
                setStatusFilter("all");
                setRunQuery("");
              }}
            />
          )}

          {dialogState && (dialogState.mode === "create" || editingJob) && (
            <ScheduleDialog
              key={dialogState.mode === "create" ? "create" : `edit:${dialogState.jobId}`}
              open
              mode={dialogState.mode}
              job={dialogState.mode === "edit" ? editingJob : null}
              sessions={sessions}
              models={models}
              runs={editingJob ? (scopedRuns ?? []) : []}
              loadingRuns={loadingScopedRuns}
              loadFailed={scopedFailed}
              busyId={busyId}
              nowMs={nowMs}
              onClose={() => setDialogState(null)}
              onSave={handleSaveJob}
              onToggleEnabled={handleToggleEnabled}
              onTrigger={(jobId) => handleTrigger(jobId)}
              onDelete={handleDeleteJob}
              onOpenRun={setSelectedRun}
              onRetryRuns={() => {
                if (editingJobId) void fetchScopedRuns(editingJobId);
              }}
              onManageProviders={onManageProviders}
            />
          )}

          <RunDetailDialog
            key={selectedRun?.runId ?? "closed"}
            run={selectedRun}
            jobTitle={
              selectedRun ? (jobTitles.get(selectedRun.jobId) ?? selectedRun.jobId) : undefined
            }
            busyId={busyId}
            actionError={dialogError}
            hideFilterByJob={Boolean(editingJob)}
            onClose={() => {
              setDialogError(null);
              setSelectedRun(null);
            }}
            onRerunJob={handleRerunFromDialog}
            onFilterByJob={handleOpenJob}
            onOpenSession={onOpenSession ? handleOpenRunSession : undefined}
          />
        </div>
      )}
    </PanelShell>
  );
}

function PrimaryTab({
  active,
  label,
  count,
  alertCount = 0,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  alertCount?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6.5 items-center gap-1.5 rounded-md px-2.5 text-footnote whitespace-nowrap transition-colors cursor-pointer",
        active
          ? "coco-glass-active-pill font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span>{label}</span>
      <span className="font-mono text-caption text-muted-foreground tabular-nums">{count}</span>
      {alertCount > 0 && (
        <span
          role="img"
          className="h-1.5 w-1.5 rounded-full bg-destructive"
          aria-label={`${alertCount} 条异常`}
          title={`${alertCount} 条异常`}
        />
      )}
    </button>
  );
}
