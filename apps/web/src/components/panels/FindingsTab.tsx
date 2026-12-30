import { AlertOctagon } from "lucide-react";
import { PanelEmptyState } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { type FindingDto, orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { InsetDivider, StatusDot, type TabData } from "./extension-tab";

const FINDING_STATUS_LABEL: Record<FindingDto["status"], string> = {
  open: "待处理",
  ack: "已知悉",
  resolved: "已解决",
  ignored: "已忽略",
};

const FINDING_SEVERITY_META: Record<FindingDto["severity"], { label: string; dot: string }> = {
  critical: { label: "严重", dot: "bg-red-500" },
  warning: { label: "警告", dot: "bg-amber-400" },
  info: { label: "提示", dot: "bg-zinc-400 dark:bg-zinc-500" },
};

export type FindingFilter = "all" | FindingDto["status"];
export function FindingsTab({
  panel,
  findingFilter,
  setFindingFilter,
}: {
  panel: TabData<FindingDto[]>;
  findingFilter: FindingFilter;
  setFindingFilter: (filter: FindingFilter) => void;
}) {
  const { data: findings, loading, busyId, load, runMutation } = panel;
  const handleFindingStatus = (findingId: string, status: FindingDto["status"]) =>
    runMutation(
      findingId,
      async () => {
        await orpc.finding.transitionStatus({ findingId, status });
        await load();
      },
      "更新发现状态失败",
    );

  const isInitialFindingsLoading = loading && findings.length === 0;

  const filteredFindings =
    findingFilter === "all" ? findings : findings.filter((item) => item.status === findingFilter);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {(["all", "open", "ack", "resolved", "ignored"] as const).map((statusKey) => (
          <button
            key={statusKey}
            type="button"
            onClick={() => setFindingFilter(statusKey)}
            className={cn(
              "rounded-full px-2.5 py-1 transition-colors cursor-pointer",
              findingFilter === statusKey
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {statusKey === "all" ? "全部" : FINDING_STATUS_LABEL[statusKey]}
          </button>
        ))}
      </div>
      {isInitialFindingsLoading ? (
        <PanelListSkeleton rows={3} />
      ) : filteredFindings.length === 0 ? (
        <PanelEmptyState
          icon={AlertOctagon}
          title="暂无异常发现"
          description="扩展巡检产生的待核查事项会集中列在此处。"
        />
      ) : (
        <div className="coco-surface-card rounded-2xl py-1">
          {filteredFindings.map((finding, index) => {
            const severity = FINDING_SEVERITY_META[finding.severity];
            return (
              <div key={finding.findingId}>
                {index > 0 && <InsetDivider />}
                <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-muted/35">
                  <div className="min-w-0 flex-1 space-y-1" data-text-selectable>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <StatusDot dot={severity.dot} label={severity.label} />
                      <span className="text-[13px] font-medium text-foreground">
                        {finding.summary}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {FINDING_STATUS_LABEL[finding.status]}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {finding.extensionId} · {finding.checkId}
                      {finding.entityUri ? ` · ${finding.entityUri}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {finding.status === "open" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "ack")}
                      >
                        确认知悉
                      </Button>
                    )}
                    {(finding.status === "open" || finding.status === "ack") && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "ignored")}
                      >
                        忽略
                      </Button>
                    )}
                    {finding.status !== "resolved" && finding.status !== "ignored" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "resolved")}
                      >
                        标记已解决
                      </Button>
                    )}
                    {(finding.status === "resolved" || finding.status === "ignored") && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "open")}
                      >
                        重新打开
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
