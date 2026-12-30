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
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PanelEmptyState } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@/components/ui/frame";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getDesktopBridge } from "@/lib/desktop";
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
  const totalPluginCount = installedList.length + catalogOnlyList.length;

  return { installedList, catalogOnlyList, totalPluginCount };
}

export function usePluginTab(panel: TabData<PluginListDto>) {
  const { busyId, load, runMutation } = panel;
  const [manualDir, setManualDir] = useState("");
  const [manualDirError, setManualDirError] = useState<string | null>(null);
  const [showManualInput, setShowManualInput] = useState(false);
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});
  const [removeTarget, setRemoveTarget] = useState<InstalledPluginSummaryDto | null>(null);
  const desktop = getDesktopBridge();

  const refreshPlugins = () => Promise.all([load(), loadInstalledWebPlugins({ force: true })]);
  const installDir = (dir: string, busyKey = "__install__") =>
    runMutation(
      busyKey,
      async () => {
        await orpc.plugin.install({ dir });
        setManualDir("");
        setManualDirError(null);
        setShowManualInput(false);
        await refreshPlugins();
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
        await refreshPlugins();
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
        await refreshPlugins();
      },
      "移除插件失败",
    );
  };

  const addButton = (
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
  );
  const isPluginExpanded = (name: string, hasCard: boolean) => {
    if (!hasCard) return false;
    return expandedPlugins[name] ?? false;
  };

  const togglePluginExpanded = (name: string, current: boolean) => {
    setExpandedPlugins((prev) => ({ ...prev, [name]: !current }));
  };

  const manualForm = showManualInput && !desktop && (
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
  );
  return {
    addButton,
    panel,
    manualForm,
    desktop,
    installDir,
    handleTogglePlugin,
    handleConfirmRemovePlugin,
    removeTarget,
    setRemoveTarget,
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
  const {
    panel,
    manualForm,
    desktop,
    installDir,
    handleTogglePlugin,
    handleConfirmRemovePlugin,
    removeTarget,
    setRemoveTarget,
    isPluginExpanded,
    togglePluginExpanded,
  } = state;
  const { data: plugins, loading, busyId } = panel;
  const webIssues = useSyncExternalStore(subscribeWebPluginIssues, getWebPluginIssues);
  useSyncExternalStore(subscribePluginSettingsRegistry, getPluginSettingsRegistryVersion);

  const { installedList, catalogOnlyList, totalPluginCount } = pluginLists(plugins);
  const allIssues = [
    ...plugins.issues.filter((i) => i.reason !== "disabled"),
    ...webIssues.map((i) => ({
      name: i.name,
      version: i.version,
      reason: "web_load_error",
      message: `界面加载失败：${i.message}`,
    })),
  ];

  const isInitialPluginsLoading = loading && totalPluginCount === 0 && allIssues.length === 0;

  return (
    <>
      {manualForm}

      {plugins.restartRequired && (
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
                      <div className={cn("mt-2.5", embedded ? "pb-1" : "px-4 pb-3 sm:pl-[56px]")}>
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
                        onClick={() => void installDir(plugin.sourceDir, `install:${plugin.name}`)}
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
      )}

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
    </>
  );
}
