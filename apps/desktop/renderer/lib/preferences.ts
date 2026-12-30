import { STORAGE_KEYS } from "@/lib/constants";
import { readStorageJson, writeStorageJson } from "@/lib/storage";

export type FontSizePreference = "compact" | "default" | "large";

export interface AppPreferences {
  fontSize: FontSizePreference;
  fullWidth: boolean;
  defaultSendMode: "steer" | "follow_up";
  foldCompletedTurns: boolean;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  fontSize: "default",
  fullWidth: false,
  defaultSendMode: "steer",
  foldCompletedTurns: true,
};

export function loadAppPreferences(): AppPreferences {
  const parsed = readStorageJson<AppPreferences>(STORAGE_KEYS.appPrefs);
  if (!parsed) return DEFAULT_APP_PREFERENCES;
  return {
    fontSize:
      parsed.fontSize === "compact" || parsed.fontSize === "large" ? parsed.fontSize : "default",
    fullWidth: Boolean(parsed.fullWidth),
    defaultSendMode: parsed.defaultSendMode === "follow_up" ? "follow_up" : "steer",
    foldCompletedTurns: parsed.foldCompletedTurns !== false,
  };
}

export function saveAppPreferences(prefs: AppPreferences): void {
  writeStorageJson(STORAGE_KEYS.appPrefs, prefs);
}
