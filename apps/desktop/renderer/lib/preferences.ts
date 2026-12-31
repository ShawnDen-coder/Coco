import { STORAGE_KEYS } from "@/lib/constants";
import { readStorageJson, writeStorageJson } from "@/lib/storage";

export const FONT_SIZE_LABELS = {
  smaller: "更小",
  compact: "较小",
  default: "默认",
  large: "较大",
  larger: "更大",
};

export type FontSizePreference = keyof typeof FONT_SIZE_LABELS;

export function isFontSizePreference(value: unknown): value is FontSizePreference {
  return typeof value === "string" && Object.hasOwn(FONT_SIZE_LABELS, value);
}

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
    fontSize: isFontSizePreference(parsed.fontSize)
      ? parsed.fontSize
      : DEFAULT_APP_PREFERENCES.fontSize,
    fullWidth: Boolean(parsed.fullWidth),
    defaultSendMode: parsed.defaultSendMode === "follow_up" ? "follow_up" : "steer",
    foldCompletedTurns: parsed.foldCompletedTurns !== false,
  };
}

export function saveAppPreferences(prefs: AppPreferences): void {
  writeStorageJson(STORAGE_KEYS.appPrefs, prefs);
}
