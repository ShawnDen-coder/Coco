import { settingsAppViews } from "@/settings/app-views";
import { createAppViewRegistry } from "./app-view-registry";

export type { PluginView } from "./app-view-registry";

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
} = createAppViewRegistry([...settingsAppViews]);

export type ResolvedAppView = NonNullable<ReturnType<typeof resolveAppView>>;
