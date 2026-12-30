import { AlertOctagon, Blocks, Package, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { PanelErrorBanner, PanelShell, PanelTabs } from "@/components/PanelLayout";
import { DEFAULT_FINDING_LIST_LIMIT } from "@/lib/constants";
import { orpc, type PluginListDto } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { useTabData } from "./extension-tab";
import { type FindingFilter, FindingsTab } from "./FindingsTab";
import { PluginsTab, pluginLists, usePluginTab } from "./PluginsTab";
import { RevisionsTab } from "./RevisionsTab";

type ExtensionsTab = "plugins" | "revisions" | "findings";

const loadPlugins = () => orpc.plugin.list();
const loadRevisions = () => orpc.extension.listRevisions();
const loadFindings = () => orpc.finding.list({ limit: DEFAULT_FINDING_LIST_LIMIT });
const EMPTY_PLUGINS: PluginListDto = {
  active: [],
  issues: [],
  installed: [],
  available: [],
  webPlugins: [],
  restartRequired: false,
};
export function ExtensionsPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const [tab, setTab] = useState<ExtensionsTab>("plugins");

  const plugins = useTabData(EMPTY_PLUGINS, loadPlugins, "加载插件失败");
  const revisions = useTabData([], loadRevisions, "加载扩展版本失败");
  const findings = useTabData([], loadFindings, "加载异常发现失败");
  const pluginTab = usePluginTab(plugins);
  const reloadPlugins = plugins.load;
  useEffect(() => {
    if (import.meta.env.DEV) return window.cocoDesktop.onPluginsChanged(() => void reloadPlugins());
  }, [reloadPlugins]);
  const [findingFilter, setFindingFilter] = useState<FindingFilter>("all");
  const { error } = { plugins, revisions, findings }[tab];
  const loading = plugins.loading || revisions.loading || findings.loading;
  const load = () => Promise.all([plugins.load(), revisions.load(), findings.load()]);
  const totalPluginCount = pluginLists(plugins.data).length;
  const tabs = (
    <PanelTabs
      activeTab={tab}
      onSelect={setTab}
      tabs={[
        { id: "plugins", label: "插件", count: totalPluginCount, icon: Package },
        { id: "revisions", label: "扩展版本", count: revisions.data.length, icon: Blocks },
        { id: "findings", label: "异常发现", count: findings.data.length, icon: AlertOctagon },
      ]}
    />
  );
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabs}
        {tab === "plugins" && pluginTab.addButton}
      </div>
      {tab === "plugins" && <PluginsTab state={pluginTab} embedded={embedded} />}
      {tab === "revisions" && <RevisionsTab panel={revisions} />}
      {tab === "findings" && (
        <FindingsTab
          panel={findings}
          findingFilter={findingFilter}
          setFindingFilter={setFindingFilter}
        />
      )}
    </>
  );
  if (embedded) {
    return (
      <div className="w-full space-y-5">
        <div className="flex items-center justify-between gap-4 pr-10">
          <h2 className="text-[18px] font-semibold leading-6 tracking-[-0.02em]">扩展</h2>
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
      </div>
    );
  }

  return (
    <PanelShell title="扩展" loading={loading} onRefresh={() => void load()} error={error}>
      {content}
    </PanelShell>
  );
}
