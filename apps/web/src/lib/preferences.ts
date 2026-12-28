export type FontSizePreference = "compact" | "default" | "large";

export interface AppPreferences {
  fontSize: FontSizePreference;
  fullWidth: boolean;
  defaultSendMode: "steer" | "follow_up";
  foldCompletedTurns: boolean;
}

const APP_PREFS_KEY = "coco:app-prefs:v1";

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  fontSize: "default",
  fullWidth: false,
  defaultSendMode: "steer",
  foldCompletedTurns: true,
};

export function loadAppPreferences(): AppPreferences {
  try {
    const raw = window.localStorage.getItem(APP_PREFS_KEY);
    if (!raw) return DEFAULT_APP_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return {
      fontSize:
        parsed.fontSize === "compact" || parsed.fontSize === "large" ? parsed.fontSize : "default",
      fullWidth: Boolean(parsed.fullWidth),
      defaultSendMode: parsed.defaultSendMode === "follow_up" ? "follow_up" : "steer",
      foldCompletedTurns: parsed.foldCompletedTurns !== false,
    };
  } catch {
    return DEFAULT_APP_PREFERENCES;
  }
}

export function saveAppPreferences(prefs: AppPreferences): void {
  try {
    window.localStorage.setItem(APP_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage access errors.
  }
}
