import { Tooltip } from "@base-ui/react/tooltip";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Globe,
  Package,
  RotateCcw,
  Server,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { PanelEmptyState } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  type ExtensionRevisionDto,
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
import { InsetDivider, type TabData } from "./extension-tab";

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
  web_load_error: "界面加载失败",
};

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

function PluginWarning({ title, messages }: { title: string; messages: string[] }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        aria-label={`${title} 加载异常`}
        aria-description={messages.join("；")}
        className="-mx-1 inline-flex size-6 shrink-0 items-center justify-center rounded text-amber-600 focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400"
      >
        <AlertTriangle className="size-3.5" aria-hidden="true" />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={4} className="z-[60]">
          <Tooltip.Popup
            role="tooltip"
            className="max-w-xs whitespace-pre-line rounded-lg bg-foreground px-3 py-2 text-footnote leading-relaxed text-background shadow-md [overflow-wrap:anywhere]"
          >
            {messages.join("\n")}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function pluginLists(plugins: PluginListDto) {
  const installedList = plugins.installed ?? [];
  const installedNames = new Set(installedList.map((p) => p.name));
  const catalogOnlyList = (plugins.available ?? []).filter((p) => !installedNames.has(p.name));
  return [...installedList, ...catalogOnlyList];
}

async function pickPluginDirectory() {
  try {
    return await window.cocoDesktop.pickDirectory();
  } catch (cause) {
    throw new Error("无法打开文件夹选择器，请重试。", { cause });
  }
}

export function usePluginTab(panel: TabData<PluginListDto>) {
  const { busyId, load, runMutation } = panel;
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});
  const [confirmRemoveName, setConfirmRemoveName] = useState<string | null>(null);

  const refreshPlugins = () => Promise.all([load(), loadInstalledWebPlugins({ force: true })]);
  const installDir = (dir?: string, busyKey = "__install__") =>
    runMutation(
      busyKey,
      async () => {
        const selectedDir = dir ?? (await pickPluginDirectory());
        if (!selectedDir) return;
        await orpc.plugin.install({ dir: selectedDir });
        await refreshPlugins();
      },
      "添加插件失败",
    );

  const handleTogglePlugin = (plugin: InstalledPluginSummaryDto, nextEnabled: boolean) =>
    runMutation(
      plugin.name,
      async () => {
        await orpc.plugin.setEnabled({ name: plugin.name, enabled: nextEnabled });
        await refreshPlugins();
      },
      nextEnabled ? "启用插件失败" : "停用插件失败",
    );

  const handleRemovePlugin = (pluginName: string) =>
    runMutation(
      pluginName,
      async () => {
        await orpc.plugin.remove({ name: pluginName });
        setConfirmRemoveName(null);
        await refreshPlugins();
      },
      "移除插件失败",
    );

  const addButton = (
    <Button
      variant="ghost"
      size="icon-sm"
      title="添加本地插件"
      aria-label="添加本地插件"
      disabled={busyId !== null}
      onClick={() => void installDir()}
      className="text-muted-foreground hover:text-foreground"
    >
      <FolderPlus className="h-4 w-4" />
    </Button>
  );
  const isPluginExpanded = (name: string, hasCard: boolean) => {
    if (!hasCard) return false;
    return expandedPlugins[name] ?? false;
  };

  const togglePluginExpanded = (name: string, current: boolean) => {
    setExpandedPlugins((prev) => ({ ...prev, [name]: !current }));
  };

  return {
    addButton,
    panel,
    installDir,
    handleTogglePlugin,
    handleRemovePlugin,
    confirmRemoveName,
    setConfirmRemoveName,
    isPluginExpanded,
    togglePluginExpanded,
  };
}

const REVISION_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  validated: "已校验",
  active: "生效中",
  superseded: "已替换",
  disabled: "已停用",
};

function ExtensionRevisionsSection() {
  const [open, setOpen] = useState(false);
  const [revisions, setRevisions] = useState<ExtensionRevisionDto[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadRevisions = async () => {
    setLoadError(null);
    try {
      const next = await orpc.extension.listRevisions();
      setRevisions(next);
      setLoadedOnce(true);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "加载扩展修订失败");
    }
  };

  const handleToggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next && !loadedOnce) {
      void loadRevisions();
    }
  };

  const handleRollback = async (extId: string, version: number) => {
    setBusyKey(`${extId}:${version}`);
    setLoadError(null);
    try {
      await orpc.extension.rollback({ extensionId: extId, targetVersion: version });
      await loadRevisions();
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "回滚扩展修订失败");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="rounded-xl border border-border/60 bg-muted/15">
      <button
        type="button"
        aria-expanded={open}
        onClick={handleToggleOpen}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-footnote font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          扩展修订与回滚
        </span>
        {loadedOnce && (
          <span className="font-mono text-caption tabular-nums">{revisions.length}</span>
        )}
      </button>
      {open && (
        <div className="divide-y divide-border/50 border-t border-border/50 px-3.5 py-1.5">
          {loadError && (
            <p role="alert" data-text-selectable className="py-2 text-footnote text-destructive">
              {loadError}
            </p>
          )}
          {!loadedOnce && !loadError ? (
            <p className="py-3 text-footnote text-muted-foreground">正在加载修订历史…</p>
          ) : revisions.length === 0 ? (
            <p className="py-3 text-footnote text-muted-foreground">暂无声明式扩展修订记录。</p>
          ) : (
            revisions.map((rev) => {
              const key = `${rev.extensionId}:${rev.version}`;
              return (
                <div key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        data-text-selectable
                        className="truncate font-mono text-footnote font-medium text-foreground"
                      >
                        {rev.extensionId}@v{rev.version}
                      </span>
                      <Badge tone={rev.status === "active" ? "success" : "neutral"}>
                        {REVISION_STATUS_LABEL[rev.status] ?? rev.status}
                      </Badge>
                    </div>
                  </div>
                  {rev.status !== "active" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyKey !== null}
                      onClick={() => void handleRollback(rev.extensionId, rev.version)}
                    >
                      {busyKey === key ? "回滚中…" : "回滚至此版本"}
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}

export function PluginsTab({
  state,
  embedded,
}: {
  state: ReturnType<typeof usePluginTab>;
  embedded: boolean;
}) {
  const {
    panel,
    installDir,
    handleTogglePlugin,
    handleRemovePlugin,
    confirmRemoveName,
    setConfirmRemoveName,
    isPluginExpanded,
    togglePluginExpanded,
  } = state;
  const { data: plugins, loading, busyId } = panel;
  const webIssues = useSyncExternalStore(subscribeWebPluginIssues, getWebPluginIssues);
  useSyncExternalStore(subscribePluginSettingsRegistry, getPluginSettingsRegistryVersion);

  const rows = pluginLists(plugins);
  const totalPluginCount = rows.length;
  const issuesByName = new Map<string, string[]>();
  const unmatchedIssues = [];
  const names = new Set(rows.map((plugin) => plugin.name));
  const allIssues = [
    ...plugins.issues.filter((issue) => issue.reason !== "disabled"),
    ...webIssues.map((issue) => ({ ...issue, reason: "web_load_error" })),
  ];
  for (const issue of allIssues) {
    if (!names.has(issue.name)) {
      unmatchedIssues.push(issue);
      continue;
    }
    const label = ISSUE_REASON_LABEL[issue.reason] ?? issue.reason;
    const messages = issuesByName.get(issue.name) ?? [];
    messages.push(issue.message ? `${label}：${issue.message}` : label);
    issuesByName.set(issue.name, messages);
  }

  const isInitialPluginsLoading = loading && totalPluginCount === 0 && allIssues.length === 0;

  return (
    <>
      {plugins.restartRequired && (
        <Alert variant="warning" className="py-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          <AlertDescription className="text-footnote">技能目录待重启同步</AlertDescription>
          <AlertAction>
            <Button variant="secondary" size="sm" onClick={() => window.cocoDesktop.relaunchApp()}>
              <RotateCcw className="h-3 w-3" />
              重启
            </Button>
          </AlertAction>
        </Alert>
      )}

      {isInitialPluginsLoading ? (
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
              {rows.map((plugin, index) => {
                const fromCatalog = "sourceDir" in plugin;
                const enabled = !fromCatalog && plugin.enabled;
                const warnings = issuesByName.get(plugin.name);
                const status = fromCatalog
                  ? { dot: "bg-muted-foreground/35", label: "未安装" }
                  : getInstalledStatus(plugin);
                const SettingsCard = enabled ? getPluginSettingsCard(plugin.name) : undefined;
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
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-footnote font-semibold text-foreground">
                          {plugin.title.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-subheadline font-medium text-foreground">
                              {plugin.title}
                            </span>
                            {warnings ? (
                              <PluginWarning title={plugin.title} messages={warnings} />
                            ) : (
                              <span
                                role="img"
                                className={cn("h-1.5 w-1.5 shrink-0 rounded-full", status.dot)}
                                title={status.label}
                                aria-label={status.label}
                              />
                            )}
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              {plugin.hasServer && (
                                <span role="img" title="包含后台能力" aria-label="后台">
                                  <Server className="h-3 w-3" aria-hidden="true" />
                                </span>
                              )}
                              {plugin.hasWeb && (
                                <span role="img" title="包含界面部件" aria-label="界面">
                                  <Globe className="h-3 w-3" aria-hidden="true" />
                                </span>
                              )}
                              {plugin.hasSkills && (
                                <span role="img" title="包含技能" aria-label="技能">
                                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                                </span>
                              )}
                            </span>
                          </div>
                          <div
                            data-text-selectable
                            className="truncate font-mono text-caption text-muted-foreground tabular-nums"
                          >
                            {plugin.name}@{plugin.version}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {SettingsCard && (
                          <Button
                            variant="ghost"
                            size="sm"
                            title={expanded ? "收起配置" : "展开配置"}
                            aria-label={expanded ? "收起配置" : "展开配置"}
                            aria-expanded={expanded}
                            onClick={() => togglePluginExpanded(plugin.name, expanded)}
                            className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>{expanded ? "收起" : "配置"}</span>
                          </Button>
                        )}
                        {!fromCatalog && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title={`移除 ${plugin.title}`}
                            aria-label={`移除 ${plugin.title}`}
                            disabled={busyId !== null}
                            onClick={() => setConfirmRemoveName(plugin.name)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        )}
                        <Switch
                          size="sm"
                          checked={enabled}
                          disabled={busyId !== null}
                          aria-label={plugin.title}
                          title={fromCatalog ? "安装并启用" : enabled ? "停用" : "启用"}
                          onCheckedChange={(checked) => {
                            if (fromCatalog) {
                              void installDir(plugin.sourceDir, plugin.name);
                            } else {
                              void handleTogglePlugin(plugin, checked);
                            }
                          }}
                        />
                      </div>
                    </div>
                    {!fromCatalog && confirmRemoveName === plugin.name && (
                      <div className="mx-1 mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-footnote">
                        <span>确定移除 {plugin.title}？相关界面和工具将停用。</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyId !== null}
                            onClick={() => setConfirmRemoveName(null)}
                          >
                            取消
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busyId !== null}
                            onClick={() => void handleRemovePlugin(plugin.name)}
                          >
                            确认移除
                          </Button>
                        </div>
                      </div>
                    )}
                    {SettingsCard && expanded && (
                      <div className={cn("mt-2.5", embedded ? "pb-1" : "px-4 pb-3 sm:pl-[56px]")}>
                        <SettingsCard />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {unmatchedIssues.map((issue) => (
            <Alert key={`${issue.name}:${issue.reason}:${issue.message}`} variant="warning">
              <AlertTriangle className="size-3.5" />
              <AlertDescription
                data-text-selectable
                className="flex flex-wrap items-baseline gap-x-1"
              >
                {issue.name !== "runtime" && <span>{issue.name} ·</span>}
                <span>{ISSUE_REASON_LABEL[issue.reason] ?? issue.reason}</span>
                {issue.message && <span>{issue.message}</span>}
              </AlertDescription>
            </Alert>
          ))}
          {embedded && <ExtensionRevisionsSection />}
        </div>
      )}
    </>
  );
}
