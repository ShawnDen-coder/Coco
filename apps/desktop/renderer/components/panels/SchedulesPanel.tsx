import { Clock, Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelEmptyState, PanelShell } from "@/components/PanelLayout";
import { SchedulesPanelSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_RUN_HISTORY_LIMIT } from "@/lib/constants";
import { type JobRunSummaryDto, type JobSummaryDto, orpc } from "@/lib/orpc";
import { formatTrigger, RUN_STATUS_LABEL } from "@/lib/presentation";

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

  const handleToggleEnabled = (job: JobSummaryDto, nextEnabled: boolean) =>
    runMutation(
      job.jobId,
      async () => {
        await orpc.scheduler.setEnabled({ jobId: job.jobId, enabled: nextEnabled });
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

  const isInitialLoading = loading && jobs.length === 0 && runs.length === 0;

  return (
    <PanelShell title="定时任务" loading={loading} onRefresh={() => void load()} error={error}>
      {isInitialLoading ? (
        <SchedulesPanelSkeleton />
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-footnote font-medium text-muted-foreground">已注册任务</h2>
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
                        <span className="text-body font-medium text-foreground">{job.jobId}</span>
                        {job.isStale && <Badge tone="warning">超期未成功</Badge>}
                        {!job.enabled && <Badge tone="neutral">已暂停</Badge>}
                      </div>
                      <div className="mt-0.5 text-footnote text-muted-foreground tabular-nums">
                        {formatTrigger(job.trigger)} · 漏跑策略：{job.misfirePolicy} · 连续失败：
                        {job.consecutiveFailures}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <Switch
                        size="sm"
                        checked={job.enabled}
                        disabled={busyId === job.jobId}
                        aria-label={`${job.enabled ? "暂停" : "启用"}任务 ${job.jobId}`}
                        onCheckedChange={(checked) =>
                          void handleToggleEnabled(job, Boolean(checked))
                        }
                      />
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
            <h2 className="text-footnote font-medium text-muted-foreground">最近运行记录</h2>
            {runs.length === 0 ? (
              <div className="coco-surface-card rounded-2xl px-4 py-6 text-footnote text-muted-foreground">
                暂无运行记录。
              </div>
            ) : (
              <div className="coco-surface-card overflow-x-auto rounded-2xl" data-text-selectable>
                <table className="w-full text-left text-footnote">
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
                        <td className="px-3 py-2 text-muted-foreground">
                          {run.errorMessage ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </PanelShell>
  );
}
