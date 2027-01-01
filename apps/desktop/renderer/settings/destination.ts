export type SettingsTabId =
  "preferences" | "providers" | "extensions" | "genui" | "audit" | "about";

export type SettingsDestination = SettingsTabId | "mcp" | { pluginName: string };
