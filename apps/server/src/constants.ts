export const SECOND_MS = 1_000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
export const YEAR_MS = 365 * DAY_MS;

export const KB = 1024;
export const MB = 1024 * KB;

export const DEFAULT_PORT = 3000;
export const DEFAULT_DATA_DIR = "./.data";
export const DEFAULT_WEB_DIST_DIR = "../web/dist";

export const DEFAULT_APPROVAL_TIMEOUT_MS = 10 * MINUTE_MS;
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15 * SECOND_MS;
export const DEFAULT_BUSY_TIMEOUT_MS = 5 * SECOND_MS;

export const DEFAULT_AUTH_USER_HEADER = "x-auth-user";
export const DEFAULT_AUTH_NAME_HEADER = "x-auth-name";
export const DEFAULT_AUTH_ROLES_HEADER = "x-auth-roles";

export const DEFAULT_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_STATIC_CACHE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export const DEFAULT_UPLOAD_MAX_BYTES = 20 * MB;
export const DEFAULT_UPLOAD_OVERHEAD_BYTES = 64 * KB;

export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 500;
export const DEFAULT_RUN_LIST_LIMIT = 50;
export const MAX_RUN_LIST_LIMIT = 200;
export const DEFAULT_MAX_NOTE_LENGTH = 500;

export const DEFAULT_STALE_AFTER_MS = HOUR_MS;
export const DEFAULT_APPROVAL_TTL_MS = DAY_MS;
export const DEFAULT_SNAPSHOT_TTL_MS = DAY_MS;
export const DEFAULT_SNAPSHOT_MAX_BYTES = 10 * MB;
export const DEFAULT_SNAPSHOT_PREVIEW_ROWS = 5;

export const DEFAULT_DATASET_MAX_ROWS = 50_000;
export const DEFAULT_DATASET_MAX_BYTES = 20 * MB;

export const DEFAULT_MAINTENANCE_INTERVAL_MS = 10 * MINUTE_MS;
export const DEFAULT_JOB_RUN_RETENTION_MS = 30 * DAY_MS;
export const DEFAULT_KEEP_SUPERSEDED_PER_DATASET = 10;

export const DEFAULT_MAX_GRANT_TTL_MS = YEAR_MS;
export const DEFAULT_MIN_INTERVAL_MS = SECOND_MS;
export const DEFAULT_MAX_CRON_SCAN_SLOTS = 500;

export const DEFAULT_LEASE_MS = MINUTE_MS;
export const DEFAULT_MAX_CONCURRENT_RUNS = 4;
export const DEFAULT_MAX_CATCH_UP_RUNS = 10;
export const DEFAULT_SCHEDULER_TICK_INTERVAL_MS = 10 * SECOND_MS;

export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 30 * SECOND_MS;
export const DEFAULT_MAX_READ_RETRIES = 2;
export const DEFAULT_BASE_BACKOFF_MS = 100;
export const DEFAULT_MAX_BACKOFF_MS = 5 * SECOND_MS;
export const RATE_LIMIT_WINDOW_MS = MINUTE_MS;

export const MAX_ATTACHMENT_NAME_LEN = 120;
export const MAX_HEADER_VALUE_LEN = 128;
export const DEFAULT_INLINE_TEXT_LEN = 500;

export const EVENT_BUFFER_LIMIT = 4_000;
export const CONTROL_BUFFER_LIMIT = 1_000;
export const REQUEST_ID_LIMIT = 200;
export const DEFAULT_START_TIMEOUT_MS = 30 * SECOND_MS;
export const DEFAULT_SESSION_TITLE = "新对话";
