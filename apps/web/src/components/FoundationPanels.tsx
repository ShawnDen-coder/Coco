import { AlertTriangle, CheckCircle2, Clock, Database, Play, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";
import {
  type ConnectorHealthDto,
  type DatasetRowsPageDto,
  type DatasetSummaryDto,
  type JobRunSummaryDto,
  type JobSummaryDto,
  orpc,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";

const CONNECTOR_STATE_LABEL: Record<ConnectorHealthDto["state"], string> = {
  healthy: "正常",
  degraded_rate_limit: "限流降级",
  degraded_auth_required: "凭证待重授",
  circuit_open: "熔断中",
  unavailable_in_mode: "当前模式不可用",
};

const RUN_STATUS_LABEL: Record<JobRunSummaryDto["status"], string> = {
  pending: "排队中",
  running: "运行中",
  waiting_approval: "待审批",
  succeeded: "成功",
  failed: "失败",
  aborted: "已中止",
  interrupted_unknown: "中断待核验",
};

function formatTrigger(trigger: JobSummaryDto["trigger"]): string {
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

export function DatasetsPanel() {
  const [health, setHealth] = useState<ConnectorHealthDto[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState<DatasetRowsPageDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextHealth, nextDatasets] = await Promise.all([
        orpc.connector.listHealth(),
        orpc.dataset.list(),
      ]);
      setHealth(nextHealth);
      setDatasets(nextDatasets);
      const target =
        selectedId && nextDatasets.some((d) => d.datasetId === selectedId)
          ? selectedId
          : (nextDatasets[0]?.datasetId ?? null);
      setSelectedId(target);
      if (target) {
        const nextPage = await orpc.dataset.getRows({ datasetId: target, offset: 0, limit: 50 });
        setPage(nextPage);
      } else {
        setPage(null);
      }
    } catch (err) {
      setError(getErrorMessage(err, "加载数据集状态失败"));
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectDataset = async (datasetId: string) => {
    setSelectedId(datasetId);
    setError(null);
    try {
      const nextPage = await orpc.dataset.getRows({ datasetId, offset: 0, limit: 50 });
      setPage(nextPage);
    } catch (err) {
      setError(getErrorMessage(err, "加载数据集快照失败"));
    }
  };

  const columns =
    page && page.rows.length > 0 ? [...new Set(page.rows.flatMap((row) => Object.keys(row)))] : [];
  const keyedRows = (() => {
    if (!page) return [];
    const seen = new Map<string, number>();
    return page.rows.map((row) => {
      const base =
        typeof row.id === "string" || typeof row.id === "number"
          ? `id:${row.id}`
          : JSON.stringify(row);
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return { key: `${page.snapshotId ?? "none"}:${base}#${count}`, row };
    });
  })();

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-10 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">数据集</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              读取本地原子快照与新鲜度状态，不直接穿透外部平台。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </Button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        <section className="space-y-2">
          <h2 className="text-xs font-medium text-muted-foreground">连接器健康状态</h2>
          {health.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-5 text-xs text-muted-foreground">
              当前未注册外部平台连接器。接入业务连接器后，会在此显示限流、熔断与凭证状态。
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {health.map((item) => (
                <div
                  key={item.system}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">{item.system}</div>
                    {item.lastError && (
                      <div className="truncate text-xs text-muted-foreground" data-text-selectable>
                        {item.lastError}
                      </div>
                    )}
                  </div>
                  <Badge tone={item.state === "healthy" ? "success" : "danger"}>
                    {CONNECTOR_STATE_LABEL[item.state]}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-xs font-medium text-muted-foreground">已注册数据集</h2>
          {datasets.length === 0 ? (
            <div className="coco-surface-card flex flex-col items-center gap-2 rounded-2xl px-4 py-12 text-center">
              <Database className="h-6 w-6 text-muted-foreground/70" />
              <div className="text-sm font-medium text-foreground">暂无数据集</div>
              <p className="max-w-md text-xs text-muted-foreground">
                Slice 2A 底座已就绪。后续接入具体数据源同步任务后，看板会直接查询已发布的本地快照。
              </p>
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {datasets.map((ds) => {
                const isSelected = ds.datasetId === selectedId;
                return (
                  <button
                    key={ds.datasetId}
                    type="button"
                    onClick={() => void handleSelectDataset(ds.datasetId)}
                    className={cn(
                      "flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/60 cursor-pointer",
                      isSelected && "bg-muted/70",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{ds.datasetId}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                        行数：{ds.rowCount ?? 0} · 上次同步：{ds.lastSyncedAt ?? "从未"}
                      </div>
                      {ds.lastSyncStatus === "rejected" && ds.lastError && (
                        <div className="mt-0.5 truncate text-xs text-amber-600 dark:text-amber-300">
                          最近批次被质量闸门拒绝：{ds.lastError}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {ds.isStale ? (
                        <Badge tone="warning">
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          已过期
                        </Badge>
                      ) : (
                        <Badge tone="success">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          新鲜
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {page && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium text-muted-foreground">
                快照预览 · {page.datasetId}（共 {page.totalRows} 行）
              </h2>
            </div>
            {page.rows.length === 0 ? (
              <div className="coco-surface-card rounded-2xl px-4 py-6 text-xs text-muted-foreground">
                当前无已发布的有效快照行。
              </div>
            ) : (
              <div className="coco-surface-card overflow-x-auto rounded-2xl" data-text-selectable>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border/60 text-muted-foreground">
                    <tr>
                      {columns.map((col) => (
                        <th key={col} className="px-3 py-2 font-medium whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {keyedRows.map(({ key, row }) => (
                      <tr key={key}>
                        {columns.map((col) => (
                          <td key={col} className="px-3 py-2 align-top text-foreground/90">
                            {row[col] === null || row[col] === undefined
                              ? "—"
                              : typeof row[col] === "object"
                                ? JSON.stringify(row[col])
                                : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

export function SchedulesPanel() {
  const [jobs, setJobs] = useState<JobSummaryDto[]>([]);
  const [runs, setRuns] = useState<JobRunSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextJobs, nextRuns] = await Promise.all([
        orpc.scheduler.listJobs(),
        orpc.scheduler.listRuns({ limit: 50 }),
      ]);
      setJobs(nextJobs);
      setRuns(nextRuns);
    } catch (err) {
      setError(getErrorMessage(err, "加载定时任务失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleEnabled = async (job: JobSummaryDto) => {
    setBusyJobId(job.jobId);
    setError(null);
    try {
      await orpc.scheduler.setEnabled({ jobId: job.jobId, enabled: !job.enabled });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "更新任务状态失败"));
    } finally {
      setBusyJobId(null);
    }
  };

  const handleTrigger = async (jobId: string) => {
    setBusyJobId(jobId);
    setError(null);
    try {
      await orpc.scheduler.triggerManual({ jobId });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "手动触发任务失败"));
    } finally {
      setBusyJobId(null);
    }
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-10 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">
              定时任务
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              统一管理 manual / once / interval / cron 触发、租约与运行记录。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </Button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        <section className="space-y-2">
          <h2 className="text-xs font-medium text-muted-foreground">已注册任务</h2>
          {jobs.length === 0 ? (
            <div className="coco-surface-card flex flex-col items-center gap-2 rounded-2xl px-4 py-12 text-center">
              <Clock className="h-6 w-6 text-muted-foreground/70" />
              <div className="text-sm font-medium text-foreground">暂无定时任务</div>
              <p className="max-w-md text-xs text-muted-foreground">
                调度器底座已就绪。后续注册同步或巡检操作后，可在此控制启停并查看运行租约与失败告警。
              </p>
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {jobs.map((job) => (
                <div
                  key={job.jobId}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{job.jobId}</span>
                      {job.isStale && <Badge tone="warning">超期未成功</Badge>}
                      {!job.enabled && <Badge tone="neutral">已暂停</Badge>}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {formatTrigger(job.trigger)} · 漏跑策略：{job.misfirePolicy} · 连续失败：
                      {job.consecutiveFailures}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyJobId === job.jobId}
                      onClick={() => void handleToggleEnabled(job)}
                    >
                      {job.enabled ? "暂停" : "启用"}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyJobId === job.jobId}
                      onClick={() => void handleTrigger(job.jobId)}
                    >
                      <Play className="h-3 w-3" />
                      立即运行
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-xs font-medium text-muted-foreground">最近运行记录</h2>
          {runs.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-6 text-xs text-muted-foreground">
              暂无运行记录。
            </div>
          ) : (
            <div className="coco-surface-card overflow-x-auto rounded-2xl" data-text-selectable>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border/60 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">任务</th>
                    <th className="px-3 py-2 font-medium">计划窗口</th>
                    <th className="px-3 py-2 font-medium">状态</th>
                    <th className="px-3 py-2 font-medium">Fencing</th>
                    <th className="px-3 py-2 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 tabular-nums">
                  {runs.map((run) => (
                    <tr key={run.runId}>
                      <td className="px-3 py-2 whitespace-nowrap text-foreground">{run.jobId}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {run.scheduledFor}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge
                          tone={
                            run.status === "failed" || run.status === "interrupted_unknown"
                              ? "danger"
                              : run.status === "succeeded"
                                ? "success"
                                : "neutral"
                          }
                        >
                          {RUN_STATUS_LABEL[run.status]}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {run.fencingToken}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{run.errorMessage ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
