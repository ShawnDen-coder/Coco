import { AlertOctagon, Blocks, Package, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelEmptyState, PanelShell, PanelTabs } from "@/components/PanelLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_FINDING_LIST_LIMIT } from "@/lib/constants";
import { type ExtensionRevisionDto, type FindingDto, orpc, type PluginListDto } from "@/lib/orpc";

type ExtensionsTab = "revisions" | "plugins" | "findings";

export function ExtensionsPanel() {
  const [tab, setTab] = useState<ExtensionsTab>("revisions");
  const [revisions, setRevisions] = useState<ExtensionRevisionDto[]>([]);
  const [plugins, setPlugins] = useState<PluginListDto>({ active: [], issues: [] });
  const [findings, setFindings] = useState<FindingDto[]>([]);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextRevs, nextFindings, nextPlugins] = await Promise.all([
        orpc.extension.listRevisions(),
        orpc.finding.list({ limit: DEFAULT_FINDING_LIST_LIMIT }),
        orpc.plugin.list(),
      ]);
      setRevisions(nextRevs);
      setFindings(nextFindings);
      setPlugins(nextPlugins);
    }, "加载扩展与发现队列失败");
  }, [runLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleActivate = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.activate({ extensionId: rev.extensionId, version: rev.version });
        await load();
      },
      "启用扩展失败",
    );

  const handleRollback = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.rollback({ extensionId: rev.extensionId, targetVersion: rev.version });
        await load();
      },
      "回滚扩展失败",
    );

  const handleDisable = (extensionId: string) =>
    runMutation(
      extensionId,
      async () => {
        await orpc.extension.disable({ extensionId });
        await load();
      },
      "停用扩展失败",
    );

  const handleFindingStatus = (findingId: string, status: FindingDto["status"]) =>
    runMutation(
      findingId,
      async () => {
        await orpc.finding.transitionStatus({ findingId, status });
        await load();
      },
      "更新发现状态失败",
    );

  return (
    <PanelShell
      title="扩展"
      description="管理声明式扩展包版本（校验 / 启用 / 回滚）以及通用巡检发现队列。"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
    >
      <PanelTabs
        activeTab={tab}
        onSelect={setTab}
        tabs={[
          { id: "revisions", label: `扩展版本 (${revisions.length})`, icon: Blocks },
          {
            id: "plugins",
            label: `代码插件 (${plugins.active.length})`,
            icon: Package,
          },
          { id: "findings", label: `异常发现 (${findings.length})`, icon: AlertOctagon },
        ]}
      />

      {tab === "revisions" &&
        (revisions.length === 0 ? (
          <PanelEmptyState description="暂无扩展包版本记录。" />
        ) : (
          <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
            {revisions.map((rev) => {
              const key = `${rev.extensionId}@${rev.version}`;
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {rev.extensionId} v{rev.version}
                      </span>
                      <Badge tone={rev.status === "active" ? "success" : "neutral"}>
                        {rev.status}
                      </Badge>
                      <Badge tone="info">{rev.scope}</Badge>
                    </div>
                    {rev.validationErrors.length > 0 && (
                      <div className="text-red-600 dark:text-red-300" data-text-selectable>
                        {rev.validationErrors.join("; ")}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {rev.status === "validated" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === key}
                        onClick={() => void handleActivate(rev)}
                      >
                        启用
                      </Button>
                    )}
                    {rev.status === "disabled" && rev.validationErrors.length === 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === key}
                        onClick={() => void handleRollback(rev)}
                      >
                        <RotateCcw className="h-3 w-3" />
                        回滚至此版
                      </Button>
                    )}
                    {rev.status === "active" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === rev.extensionId}
                        onClick={() => void handleDisable(rev.extensionId)}
                      >
                        停用
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {tab === "plugins" &&
        (plugins.active.length === 0 && plugins.issues.length === 0 ? (
          <PanelEmptyState description="暂未通过 plugins.lock.json 启用代码插件。" />
        ) : (
          <div className="space-y-3">
            {plugins.active.length > 0 && (
              <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
                {plugins.active.map((plugin) => (
                  <div
                    key={`${plugin.name}@${plugin.version}`}
                    className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{plugin.title}</span>
                        <span className="font-mono text-muted-foreground">
                          {plugin.name}@{plugin.version}
                        </span>
                        <Badge tone="success">active</Badge>
                      </div>
                      <div className="text-muted-foreground">
                        Operations: {plugin.operationCount} · Connectors: {plugin.connectorCount} ·
                        UI Actions: {plugin.uiActionCount}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {plugins.issues.length > 0 && (
              <div className="coco-surface-card divide-y divide-border/60 rounded-2xl border-amber-500/30">
                {plugins.issues.map((issue) => (
                  <div
                    key={`${issue.name}:${issue.reason}`}
                    className="space-y-1 px-4 py-3 text-xs"
                    data-text-selectable
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-medium text-foreground">
                        {issue.name}@{issue.version}
                      </span>
                      <Badge tone={issue.reason === "disabled" ? "neutral" : "warning"}>
                        {issue.reason}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground">{issue.message}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}

      {tab === "findings" &&
        (findings.length === 0 ? (
          <PanelEmptyState description="暂无异常发现记录。" />
        ) : (
          <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
            {findings.map((finding) => (
              <div
                key={finding.findingId}
                className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
              >
                <div className="min-w-0 space-y-1" data-text-selectable>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        finding.severity === "critical"
                          ? "danger"
                          : finding.severity === "warning"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {finding.severity}
                    </Badge>
                    <span className="text-sm font-medium text-foreground">{finding.summary}</span>
                    <Badge tone="neutral">{finding.status}</Badge>
                  </div>
                  <div className="text-muted-foreground">
                    {finding.extensionId} · {finding.checkId}
                    {finding.entityUri ? ` · ${finding.entityUri}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {finding.status === "open" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === finding.findingId}
                      onClick={() => void handleFindingStatus(finding.findingId, "ack")}
                    >
                      确认知悉
                    </Button>
                  )}
                  {finding.status !== "resolved" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyId === finding.findingId}
                      onClick={() => void handleFindingStatus(finding.findingId, "resolved")}
                    >
                      标记已解决
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
    </PanelShell>
  );
}
