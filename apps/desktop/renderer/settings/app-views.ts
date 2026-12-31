import type { BuiltinViewSpec } from "@/lib/app-view-registry";
import type { SettingsDestination } from "./SettingsDialog";

type SettingsHost = { openSettings: (destination: SettingsDestination) => void };

function settingsView(
  destination: Extract<SettingsDestination, string>,
  title: string,
  usage: string,
  { path = destination, menu = "设置" }: { path?: string; menu?: string } = {},
): BuiltinViewSpec<SettingsHost> {
  return {
    path: `settings/${path}`,
    title,
    hint: `${menu} → ${title} (${usage})`,
    open: ({ openSettings }) => openSettings(destination),
  };
}

export const settingsAppViews = [
  settingsView("preferences", "偏好设置", "theme and font size / 主题、字号"),
  settingsView(
    "providers",
    "AI Provider",
    "model providers, connections and API keys / 模型供应商、模型配置",
  ),
  settingsView(
    "mcp",
    "MCP 服务",
    "configure, add or manage Coco MCP servers / MCP 设置、添加服务",
    {
      path: "extensions/mcp",
      menu: "设置 → 扩展",
    },
  ),
];
