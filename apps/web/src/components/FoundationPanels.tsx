import { AlertTriangle, CheckCircle2, Clock, Database, Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelEmptyState, PanelShell } from "@/components/PanelLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_DATASET_PREVIEW_LIMIT, DEFAULT_RUN_HISTORY_LIMIT } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import {
  type ConnectorHealthDto,
  type DatasetRowsPageDto,
  type DatasetSummaryDto,
  type JobRunSummaryDto,
  type JobSummaryDto,
  orpc,
} from "@/lib/orpc";
import { CONNECTOR_STATE_LABEL, formatTrigger, RUN_STATUS_LABEL } from "@/lib/presentation";
import { cn } from "@/lib/utils";

export function DatasetsPanel() {
  const [health, setHealth] = useState<ConnectorHealthDto[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState<DatasetRowsPageDto | null>(null);
  const { loading, error, setError, runLoad } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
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
        const nextPage = await orpc.dataset.getRows({
          datasetId: target,
          offset: 0,
          limit: DEFAULT_DATASET_PREVIEW_LIMIT,
        });
        setPage(nextPage);
      } else {
        setPage(null);
      }
    }, "加载数据集状态失败");
  }, [runLoad, selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectDataset = async (datasetId: string) => {
    setSelectedId(datasetId);
    setError(null);
    try {
      const nextPage = await orpc.dataset.getRows({
        datasetId,
        offset: 0,
        limit: DEFAULT_DATASET_PREVIEW_LIMIT,
      });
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
    <PanelShell
      title="数据集"
      description="读取本地原子快照与新鲜度状态，不直接穿透外部平台。"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
    >
      <section className="space-y-2">
        <h2 className="text-xs font-medium text-muted-foreground">连接器健康状态</h2>
        {health.length === 0 ? (
          <div className="coco-surface-card rounded-2xl px-4 py-5 text-xs text-muted-foreground">
            当前未注册外部平台连接器。接入业务连接器后，会在此显示限流、熔断与凭证状态。
          </div>
        ) : (
          <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
            {health.map((item) => (
              <div key={item.system} className="flex items-center justify-between gap-4 px-4 py-3">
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
          <PanelEmptyState
            icon={Database}
            title="暂无数据集"
            description="Slice 2A 底座已就绪。后续接入具体数据源同步任务后，看板会直接查询已发布的本地快照。"
          />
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
    </PanelShell>
  );
}

export function SchedulesPanel() {
  const [jobs, setJobs] = useState<JobSummaryDto[]>([]);
  const [runs, setRuns] = useState<JobRunSummaryDto[]>([]);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextJobs, nextRuns] = await Promise.all([
        orpc.scheduler.listJobs(),
        orpc.scheduler.listRuns({ limit: DEFAULT_RUN_HISTORY_LIMIT }),
      ]);
      setJobs(nextJobs);
      setRuns(nextRuns);
    }, "加载定时任务失败");
  }, [runLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleEnabled = (job: JobSummaryDto) =>
    runMutation(
      job.jobId,
      async () => {
        await orpc.scheduler.setEnabled({ jobId: job.jobId, enabled: !job.enabled });
        await load();
      },
      "更新任务状态失败",
    );

  const handleTrigger = (jobId: string) =>
    runMutation(
      jobId,
      async () => {
        await orpc.scheduler.triggerManual({ jobId });
        await load();
      },
      "手动触发任务失败",
    );

  return (
    <PanelShell
      title="定时任务"
      description="统一管理 manual / once / interval / cron 触发、租约与运行记录。"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
    >
      <section className="space-y-2">
        <h2 className="text-xs font-medium text-muted-foreground">已注册任务</h2>
        {jobs.length === 0 ? (
          <PanelEmptyState
            icon={Clock}
            title="暂无定时任务"
            description="调度器底座已就绪。后续注册同步或巡检操作后，可在此控制启停并查看运行租约与失败告警。"
          />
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
                    disabled={busyId === job.jobId}
                    onClick={() => void handleToggleEnabled(job)}
                  >
                    {job.enabled ? "暂停" : "启用"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === job.jobId}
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
    </PanelShell>
  );
}
