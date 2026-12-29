import {
  AlertOctagon,
  AlertTriangle,
  Blocks,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Globe,
  Package,
  RefreshCw,
  RotateCcw,
  Server,
  Sparkles,
  Trash2,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PanelEmptyState, PanelErrorBanner, PanelShell, PanelTabs } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@/components/ui/frame";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_FINDING_LIST_LIMIT } from "@/lib/constants";
import { getDesktopBridge } from "@/lib/desktop";
import {
  type ExtensionRevisionDto,
  type FindingDto,
  type InstalledPluginSummaryDto,
  orpc,
  type PluginListDto,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";
import {
  getWebPluginIssues,
  loadInstalledWebPlugins,
  subscribeWebPluginIssues,
} from "@/plugins/runtime";
import {
  getPluginSettingsCard,
  getPluginSettingsRegistryVersion,
  subscribePluginSettingsRegistry,
} from "@/plugins/settings-registry";

type ExtensionsTab = "plugins" | "revisions" | "findings";

const REVISION_STATUS_META: Record<string, { label: string; dot: string }> = {
  draft: { label: "草稿", dot: "bg-zinc-400 dark:bg-zinc-500" },
  active: { label: "已启用", dot: "bg-emerald-500" },
  validated: { label: "已校验", dot: "bg-zinc-400 dark:bg-zinc-500" },
  disabled: { label: "已停用", dot: "bg-zinc-300 dark:bg-zinc-600" },
  invalid: { label: "校验失败", dot: "bg-red-500" },
};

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

const ISSUE_REASON_LABEL: Record<string, string> = {
  disabled: "已停用",
  untrusted: "未受信任",
  invalid_manifest: "清单无效",
  checksum_mismatch: "文件校验不一致",
  identity_mismatch: "名称或版本不匹配",
  path_escape: "路径越界",
  missing_dir: "目录不存在",
  invalid_entry: "入口无效",
  load_error: "加载失败",
};

function StatusDot({ dot, label }: { dot: string; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
      <span className={cn("h-1.5 w-1.5 rounded-full", dot)} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function InsetDivider() {
  return <div className="mx-4 h-px bg-border/60" aria-hidden="true" />;
}

function getInstalledStatus(plugin: InstalledPluginSummaryDto): { dot: string; label: string } {
  const isLoaded = plugin.loaded;
  if (!plugin.enabled) {
    return isLoaded
      ? { dot: "bg-zinc-400 dark:bg-zinc-500", label: "已加载 · 已关闭" }
      : { dot: "bg-zinc-400 dark:bg-zinc-500", label: "已停用" };
  }
  if (plugin.activated || (!plugin.hasServer && plugin.enabled)) {
    return { dot: "bg-emerald-500", label: "运行中" };
  }
  return { dot: "bg-amber-400", label: "待重启加载" };
}

export function ExtensionsPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const [tab, setTab] = useState<ExtensionsTab>("plugins");
  const [revisions, setRevisions] = useState<ExtensionRevisionDto[]>([]);
  const [plugins, setPlugins] = useState<PluginListDto>({
    active: [],
    issues: [],
    installed: [],
    available: [],
    webPlugins: [],
    restartRequired: false,
  });
  const [findings, setFindings] = useState<FindingDto[]>([]);
  const [manualDir, setManualDir] = useState("");
  const [manualDirError, setManualDirError] = useState<string | null>(null);
  const [showManualInput, setShowManualInput] = useState(false);
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});
  const [findingFilter, setFindingFilter] = useState<"all" | FindingDto["status"]>("all");
  const [removeTarget, setRemoveTarget] = useState<InstalledPluginSummaryDto | null>(null);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();
  const webIssues = useSyncExternalStore(subscribeWebPluginIssues, getWebPluginIssues);
  useSyncExternalStore(subscribePluginSettingsRegistry, getPluginSettingsRegistryVersion);
  const desktop = getDesktopBridge();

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

  const installDir = (dir: string, busyKey = "__install__") =>
    runMutation(
      busyKey,
      async () => {
        await orpc.plugin.install({ dir });
        setManualDir("");
        setManualDirError(null);
        setShowManualInput(false);
        await Promise.all([load(), loadInstalledWebPlugins({ force: true })]);
      },
      "添加插件失败",
    );

  const handleAddPlugin = async () => {
    if (desktop) {
      const picked = await desktop.pickDirectory();
      if (picked) await installDir(picked);
      return;
    }
    setShowManualInput((prev) => !prev);
    setManualDirError(null);
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = manualDir.trim();
    if (!trimmed) {
      setManualDirError("请输入本地插件目录的绝对路径");
      return;
    }
    setManualDirError(null);
    void installDir(trimmed);
  };

  const handleTogglePlugin = (plugin: InstalledPluginSummaryDto, nextEnabled: boolean) =>
    runMutation(
      plugin.name,
      async () => {
        await orpc.plugin.setEnabled({ name: plugin.name, enabled: nextEnabled });
        await Promise.all([load(), loadInstalledWebPlugins({ force: true })]);
      },
      nextEnabled ? "启用插件失败" : "停用插件失败",
    );

  const handleConfirmRemovePlugin = async () => {
    const target = removeTarget;
    if (!target) return;
    await runMutation(
      target.name,
      async () => {
        await orpc.plugin.remove({ name: target.name });
        setRemoveTarget(null);
        await Promise.all([load(), loadInstalledWebPlugins({ force: true })]);
      },
      "移除插件失败",
    );
  };

  const handleValidate = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.validate({ extensionId: rev.extensionId, version: rev.version });
        await load();
      },
      "校验扩展失败",
    );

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

  const installedList = plugins.installed ?? [];
  const installedNames = new Set(installedList.map((p) => p.name));
  const catalogOnlyList = (plugins.available ?? []).filter((p) => !installedNames.has(p.name));
  const totalPluginCount = installedList.length + catalogOnlyList.length;
  const allIssues = [
    ...plugins.issues.filter((i) => i.reason !== "disabled"),
    ...webIssues.map((i) => ({
      name: i.name,
      version: i.version,
      reason: "web_load_error",
      message: `界面加载失败：${i.message}`,
    })),
  ];

  const isPluginExpanded = (name: string, hasCard: boolean) => {
    if (!hasCard) return false;
    return expandedPlugins[name] ?? true;
  };

  const togglePluginExpanded = (name: string, current: boolean) => {
    setExpandedPlugins((prev) => ({ ...prev, [name]: !current }));
  };

  const isInitialPluginsLoading = loading && totalPluginCount === 0 && allIssues.length === 0;
  const isInitialRevisionsLoading = loading && revisions.length === 0;
  const isInitialFindingsLoading = loading && findings.length === 0;

  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PanelTabs
          activeTab={tab}
          onSelect={setTab}
          tabs={[
            { id: "plugins", label: "插件", count: totalPluginCount, icon: Package },
            { id: "revisions", label: "扩展版本", count: revisions.length, icon: Blocks },
            { id: "findings", label: "异常发现", count: findings.length, icon: AlertOctagon },
          ]}
        />
        {tab === "plugins" && (
          <Button
            variant="ghost"
            size="icon-sm"
            title="添加本地插件"
            aria-label="添加本地插件"
            disabled={busyId === "__install__"}
            onClick={() => void handleAddPlugin()}
            className="text-muted-foreground hover:text-foreground"
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
        )}
      </div>

      {tab === "plugins" && showManualInput && !desktop && (
        <Frame spacing="sm">
          <FrameHeader>
            <FrameTitle>本地目录安装</FrameTitle>
          </FrameHeader>
          <FramePanel>
            <form onSubmit={handleManualSubmit} noValidate>
              <Field data-invalid={Boolean(manualDirError)}>
                <FieldLabel htmlFor="plugin-dir-input" className="sr-only">
                  插件目录路径
                </FieldLabel>
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <Input
                    id="plugin-dir-input"
                    value={manualDir}
                    aria-invalid={Boolean(manualDirError)}
                    aria-describedby={manualDirError ? "plugin-dir-error" : undefined}
                    onChange={(e) => {
                      setManualDir(e.target.value);
                      if (manualDirError) setManualDirError(null);
                    }}
                    placeholder="/path/to/plugin"
                    className="h-8 font-mono text-[12px]"
                  />
                  <Button type="submit" size="sm" disabled={busyId === "__install__"}>
                    {busyId === "__install__" ? "..." : "安装"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowManualInput(false);
                      setManualDirError(null);
                    }}
                  >
                    取消
                  </Button>
                </div>
                {manualDirError && <FieldError id="plugin-dir-error">{manualDirError}</FieldError>}
              </Field>
            </form>
          </FramePanel>
        </Frame>
      )}

      {tab === "plugins" && plugins.restartRequired && (
        <Alert variant="warning" className="py-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          <AlertDescription className="text-[12px]">技能目录待重启同步</AlertDescription>
          {desktop && (
            <AlertAction>
              <Button variant="secondary" size="sm" onClick={() => desktop.relaunchApp()}>
                <RotateCcw className="h-3 w-3" />
                重启
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}

      {tab === "plugins" &&
        (isInitialPluginsLoading ? (
          <PanelListSkeleton rows={3} />
        ) : totalPluginCount === 0 && allIssues.length === 0 ? (
          <PanelEmptyState icon={Package} title="暂无插件" description="" />
        ) : (
          <div className="space-y-6">
            {totalPluginCount > 0 && (
              <div
                className={cn(
                  embedded ? "divide-y divide-border/60" : "coco-surface-card rounded-2xl py-1",
                )}
              >
                {installedList.map((plugin, index) => {
                  const status = getInstalledStatus(plugin);
                  const SettingsCard = plugin.enabled
                    ? getPluginSettingsCard(plugin.name)
                    : undefined;
                  const expanded = isPluginExpanded(plugin.name, Boolean(SettingsCard));
                  return (
                    <div key={plugin.name} className={embedded ? "py-2.5 first:pt-0.5" : undefined}>
                      {!embedded && index > 0 && <InsetDivider />}
                      <div
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-3 transition-colors",
                          embedded ? "py-1" : "px-4 py-3 hover:bg-muted/35",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-[12px] font-semibold text-foreground">
                            {plugin.title.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {plugin.title}
                              </span>
                              <span
                                role="img"
                                className={cn("h-1.5 w-1.5 shrink-0 rounded-full", status.dot)}
                                title={status.label}
                                aria-label={status.label}
                              />
                              <span className="inline-flex items-center gap-1 text-muted-foreground/75">
                                {plugin.hasServer && (
                                  <Server className="h-3 w-3" aria-label="后台" />
                                )}
                                {plugin.hasWeb && <Globe className="h-3 w-3" aria-label="界面" />}
                                {plugin.hasSkills && (
                                  <Sparkles className="h-3 w-3" aria-label="技能" />
                                )}
                              </span>
                            </div>
                            <div className="truncate font-mono text-[11px] text-muted-foreground/80 tabular-nums">
                              {plugin.name}@{plugin.version}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {SettingsCard && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title={expanded ? "收起配置" : "展开配置"}
                              aria-label={expanded ? "收起配置" : "展开配置"}
                              onClick={() => togglePluginExpanded(plugin.name, expanded)}
                              className="text-muted-foreground hover:text-foreground"
                            >
                              {expanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          )}
                          <Switch
                            size="sm"
                            checked={plugin.enabled}
                            disabled={busyId === plugin.name}
                            aria-label={`${plugin.enabled ? "关闭" : "开启"} ${plugin.title}`}
                            onCheckedChange={(checked) =>
                              void handleTogglePlugin(plugin, Boolean(checked))
                            }
                          />
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="移除"
                            aria-label={`移除 ${plugin.title}`}
                            disabled={busyId === plugin.name}
                            onClick={() => setRemoveTarget(plugin)}
                            className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                      {SettingsCard && expanded && (
                        <div
                          className={cn(
                            "mt-2",
                            embedded
                              ? "rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5"
                              : "px-4 pb-3 sm:pl-[56px]",
                          )}
                        >
                          <SettingsCard />
                        </div>
                      )}
                    </div>
                  );
                })}
                {catalogOnlyList.map((plugin, index) => {
                  const rowIndex = installedList.length + index;
                  return (
                    <div key={plugin.name} className={embedded ? "py-2.5 first:pt-0.5" : undefined}>
                      {!embedded && rowIndex > 0 && <InsetDivider />}
                      <div
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-3 transition-colors",
                          embedded ? "py-1" : "px-4 py-3 hover:bg-muted/35",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-[12px] font-semibold text-foreground">
                            {plugin.title.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {plugin.title}
                              </span>
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/35"
                                title="未接入"
                              />
                            </div>
                            <div className="truncate font-mono text-[11px] text-muted-foreground/80">
                              {plugin.name}@{plugin.version}
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === `install:${plugin.name}`}
                          onClick={() =>
                            void installDir(plugin.sourceDir, `install:${plugin.name}`)
                          }
                        >
                          {busyId === `install:${plugin.name}` ? "..." : "接入"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {allIssues.length > 0 && (
              <section className="space-y-2">
                <h2 className="px-1 text-[11px] font-medium text-muted-foreground">
                  加载异常 ({allIssues.length})
                </h2>
                <div className="coco-surface-card rounded-2xl py-1">
                  {allIssues.map((issue, index) => (
                    <div key={`${issue.name}:${issue.reason}:${issue.message}`}>
                      {index > 0 && <InsetDivider />}
                      <div className="space-y-1 px-4 py-3.5 text-xs" data-text-selectable>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[12px] font-medium text-foreground">
                            {issue.name}@{issue.version}
                          </span>
                          <StatusDot
                            dot="bg-amber-400"
                            label={ISSUE_REASON_LABEL[issue.reason] ?? issue.reason}
                          />
                        </div>
                        <div className="text-[12px] leading-relaxed text-muted-foreground">
                          {issue.message}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        ))}

      {tab === "revisions" &&
        (isInitialRevisionsLoading ? (
          <PanelListSkeleton rows={3} />
        ) : revisions.length === 0 ? (
          <PanelEmptyState
            icon={Blocks}
            title="暂无声明式扩展版本"
            description="安装或校验扩展包后，可在此启用、停用或回滚至历史版本。"
          />
        ) : (
          <div className="coco-surface-card rounded-2xl py-1">
            {revisions.map((rev, index) => {
              const key = `${rev.extensionId}@${rev.version}`;
              const statusMeta = REVISION_STATUS_META[rev.status] ?? {
                label: rev.status,
                dot: "bg-zinc-400",
              };
              return (
                <div key={key}>
                  {index > 0 && <InsetDivider />}
                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-muted/35">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-[13px] font-medium text-foreground">
                          {rev.extensionId}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          v{rev.version}
                        </span>
                        <StatusDot dot={statusMeta.dot} label={statusMeta.label} />
                        <span className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                          {rev.scope}
                        </span>
                      </div>
                      {rev.validationErrors.length > 0 && (
                        <div className="text-[12px] text-destructive" data-text-selectable>
                          {rev.validationErrors.join("; ")}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {rev.status === "draft" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === key}
                          onClick={() => void handleValidate(rev)}
                        >
                          校验
                        </Button>
                      )}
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
                          variant="ghost"
                          size="sm"
                          disabled={busyId === key}
                          onClick={() => void handleRollback(rev)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          回滚
                        </Button>
                      )}
                      {rev.status === "active" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === rev.extensionId}
                          onClick={() => void handleDisable(rev.extensionId)}
                        >
                          停用
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {tab === "findings" &&
        (() => {
          const filteredFindings =
            findingFilter === "all"
              ? findings
              : findings.filter((item) => item.status === findingFilter);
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
                                onClick={() =>
                                  void handleFindingStatus(finding.findingId, "ignored")
                                }
                              >
                                忽略
                              </Button>
                            )}
                            {finding.status !== "resolved" && finding.status !== "ignored" && (
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busyId === finding.findingId}
                                onClick={() =>
                                  void handleFindingStatus(finding.findingId, "resolved")
                                }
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
        })()}
    </>
  );

  const confirmModal = (
    <ConfirmDialog
      open={Boolean(removeTarget)}
      onOpenChange={(open) => {
        if (!open) setRemoveTarget(null);
      }}
      title="移除插件"
      description={`确定移除插件「${removeTarget?.title ?? ""}」吗？相关文件和锁记录会被删除。`}
      confirmLabel="移除"
      destructive
      busy={Boolean(removeTarget && busyId === removeTarget.name)}
      onConfirm={handleConfirmRemovePlugin}
    />
  );

  if (embedded) {
    return (
      <div className="max-w-[540px] space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-[18px] font-semibold leading-tight tracking-[-0.02em]">扩展</h2>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            title="刷新"
            aria-label="刷新"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>

        {error && <PanelErrorBanner message={error} />}
        {content}
        {confirmModal}
      </div>
    );
  }

  return (
    <PanelShell title="扩展" loading={loading} onRefresh={() => void load()} error={error}>
      {content}
      {confirmModal}
    </PanelShell>
  );
}
