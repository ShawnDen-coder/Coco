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
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { PanelEmptyState } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { type InstalledPluginSummaryDto, orpc, type PluginListDto } from "@/lib/orpc";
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
import { InsetDivider, StatusDot, type TabData } from "./extension-tab";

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

export function pluginLists(plugins: PluginListDto) {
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
    isPluginExpanded,
    togglePluginExpanded,
  };
}

export function PluginsTab({
  state,
  embedded,
}: {
  state: ReturnType<typeof usePluginTab>;
  embedded: boolean;
}) {
  const { panel, installDir, handleTogglePlugin, isPluginExpanded, togglePluginExpanded } = state;
  const { data: plugins, loading, busyId } = panel;
  const webIssues = useSyncExternalStore(subscribeWebPluginIssues, getWebPluginIssues);
  useSyncExternalStore(subscribePluginSettingsRegistry, getPluginSettingsRegistryVersion);

  const rows = pluginLists(plugins);
  const totalPluginCount = rows.length;
  const allIssues = [
    ...plugins.issues.filter((i) => i.reason !== "disabled"),
    ...webIssues.map((i) => ({
      name: i.name,
      version: i.version,
      reason: "web_load_error",
      message: i.message,
    })),
  ];

  const isInitialPluginsLoading = loading && totalPluginCount === 0 && allIssues.length === 0;

  return (
    <>
      {plugins.restartRequired && (
        <Alert variant="warning" className="py-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          <AlertDescription className="text-[12px]">技能目录待重启同步</AlertDescription>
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
                              {plugin.hasServer && <Server className="h-3 w-3" aria-label="后台" />}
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
                            size="sm"
                            title={expanded ? "收起面板" : "展开面板"}
                            aria-label={expanded ? "收起配置" : "展开配置"}
                            aria-expanded={expanded}
                            onClick={() => togglePluginExpanded(plugin.name, expanded)}
                            className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <span>{expanded ? "收起" : "打开"}</span>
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
      )}
    </>
  );
}
