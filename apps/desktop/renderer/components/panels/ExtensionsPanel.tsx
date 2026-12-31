import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelErrorBanner, PanelShell } from "@/components/PanelLayout";
import { orpc, type PluginListDto } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { useTabData } from "./extension-tab";
import { PluginsTab, usePluginTab } from "./PluginsTab";

const loadPlugins = () => orpc.plugin.list();
const EMPTY_PLUGINS: PluginListDto = {
  active: [],
  issues: [],
  installed: [],
  available: [],
  webPlugins: [],
  restartRequired: false,
};
export function ExtensionsPanel({
  embedded = false,
  focusMcp = false,
  focusPlugin,
}: {
  embedded?: boolean;
  focusMcp?: boolean;
  focusPlugin?: string;
} = {}) {
  const plugins = useTabData(EMPTY_PLUGINS, loadPlugins, "加载插件失败");
  const { error, loading, load } = plugins;
  const pluginTab = usePluginTab(plugins);
  const [refreshToken, setRefreshToken] = useState(0);
  const handleRefresh = useCallback(() => {
    setRefreshToken((n) => n + 1);
    void load();
  }, [load]);
  useEffect(() => {
    if (import.meta.env.DEV) return window.cocoDesktop.onPluginsChanged(() => handleRefresh());
  }, [handleRefresh]);

  const content = (
    <PluginsTab
      state={pluginTab}
      embedded={embedded}
      refreshToken={refreshToken}
      focusMcp={focusMcp}
      focusPlugin={focusPlugin}
    />
  );
  if (embedded) {
    return (
      <div className="w-full space-y-5">
        <div className="flex items-center gap-1 pr-10">
          <h2 className="mr-auto text-title font-semibold">扩展</h2>
          {pluginTab.addButton}
          <button
            type="button"
            onClick={handleRefresh}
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
      <div className="flex justify-end">{pluginTab.addButton}</div>
      {content}
    </PanelShell>
  );
}
