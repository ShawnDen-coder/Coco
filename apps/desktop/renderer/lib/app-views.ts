import { settingsAppViews } from "@/settings/app-views";
import type { SettingsDestination } from "@/settings/destination";
import { type BuiltinViewSpec, createAppViewRegistry } from "./app-view-registry";

export type { PluginView } from "./app-view-registry";

type BuiltinViewHost = {
  openSettings: (destination: SettingsDestination) => void;
  openSchedules?: () => void;
};

const scheduleAppViews: BuiltinViewSpec<BuiltinViewHost>[] = [
  {
    path: "schedules/list",
    title: "定时任务",
    hint: "左侧边栏 → 定时任务 (scheduled tasks, cron, automation / 定时任务、计划任务、自动执行)",
    open: ({ openSchedules }) => openSchedules?.(),
  },
];

// Compose feature-owned declarations once, before the first conversation or plugin loads.
export const {
  subscribeAppViews,
  getAppViewsVersion,
  unregisterAppViewsByOwner,
  listAppViewRoutes,
  listAllAppViews,
  preparePluginViews,
  resolveAppView,
  isCurrentView,
} = createAppViewRegistry<BuiltinViewHost>([...settingsAppViews, ...scheduleAppViews]);

export type ResolvedAppView = NonNullable<ReturnType<typeof resolveAppView>>;
