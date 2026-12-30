export const STORAGE_KEYS = {
  theme: "coco:theme",
  appPrefs: "coco:app-prefs:v1",
  sidebarPrefs: "coco:sidebar:prefs:v1",
} as const;

export const DEFAULT_PROVIDER_ID = "deepseek" as const;

export const DEFAULT_THEME_COLORS = {
  dark: "#111113",
  light: "#ececef",
} as const;

export const COPY_FEEDBACK_MS = 1_500;
export const STREAM_INITIAL_RETRY_MS = 1_000;
export const STREAM_MAX_RETRY_MS = 10_000;

export const DEFAULT_VISIBLE_SESSIONS_LIMIT = 8;
export const DEFAULT_RUN_HISTORY_LIMIT = 50;
export const DEFAULT_FINDING_LIST_LIMIT = 100;
