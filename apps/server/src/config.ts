import { resolve } from "node:path";
import {
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_AUTH_NAME_HEADER,
  DEFAULT_AUTH_ROLES_HEADER,
  DEFAULT_AUTH_USER_HEADER,
  DEFAULT_DATA_DIR,
  DEFAULT_PORT,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_WEB_DIST_DIR,
} from "./constants.js";
import { AppError } from "./errors.js";

export const PROVIDER_ENV_MAP = {
  DEEPSEEK_API_KEY: "deepseek",
} as const;

// Always strip common LLM provider secrets from process.env so spawned shell tools
// never inherit unrelated host credentials.
const STRIP_SECRET_ENV_NAMES = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "DEEPSEEK_API_KEY",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
] as const;

export type AuthModeConfig = "local" | "team_trusted_header";

export const DEFAULT_LOCAL_PLUGIN_ALLOWED_URLS = [
  "https://api.open-meteo.com/",
  "https://geocoding-api.open-meteo.com/",
] as const;

export type RawServerEnv = {
  NODE_ENV?: string;
  COCO_ACCESS_TOKEN?: string;
  COCO_PLUGIN_ALLOWED_COMMANDS?: string;
  COCO_PLUGIN_ALLOWED_URLS?: string;
  COCO_PLUGIN_CATALOG_DIR?: string;
  AUTH_MODE?: string;
  AUTH_USER_HEADER?: string;
  AUTH_NAME_HEADER?: string;
  AUTH_ROLES_HEADER?: string;
  PORT?: number | string;
  DATA_DIR?: string;
  WEB_DIST_DIR?: string;
  APPROVAL_TIMEOUT_MS?: number | string;
  SHUTDOWN_TIMEOUT_MS?: number | string;
} & Partial<Record<keyof typeof PROVIDER_ENV_MAP, string>>;

export interface ServerConfig {
  nodeEnv: string;
  port: number;
  dataDir: string;
  webDistDir: string;
  approvalTimeoutMs: number;
  shutdownTimeoutMs: number;
  authMode: AuthModeConfig;
  authUserHeader: string;
  authNameHeader: string;
  authRolesHeader: string;
  accessToken: string | null;
  providerApiKeys: Map<string, string>;
  pluginAllowedCommands: string[];
  pluginAllowedUrls: string[];
  pluginCatalogDir: string | null;
}

/**
 * Reads varlock-validated ENV values, stores secrets in the returned config object,
 * and deletes all sensitive keys from `targetProcessEnv` so spawned shell tools
 * never inherit credentials.
 *
 * Only `DEEPSEEK_API_KEY` is loaded into Pi `ModelRuntime`. In production with
 * `authMode === "local"`, `COCO_ACCESS_TOKEN` is mandatory; in `team_trusted_header`
 * mode, identity is asserted by the upstream SSO reverse proxy.
 */
export function loadAndStripEnv(
  source: RawServerEnv,
  targetProcessEnv: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const nodeEnv = (source.NODE_ENV?.trim() || "development").toLowerCase();
  const rawAuthMode = (source.AUTH_MODE?.trim() || "local").toLowerCase();
  if (rawAuthMode !== "local" && rawAuthMode !== "team_trusted_header") {
    throw new AppError(
      "BAD_REQUEST",
      `Unsupported AUTH_MODE "${source.AUTH_MODE}". Use "local" or "team_trusted_header".`,
    );
  }
  const authMode: AuthModeConfig = rawAuthMode;
  const rawToken = source.COCO_ACCESS_TOKEN?.trim() ?? "";
  if (nodeEnv === "production" && authMode === "local" && !rawToken) {
    throw new AppError("BAD_REQUEST", "COCO_ACCESS_TOKEN is required in production");
  }

  delete targetProcessEnv.COCO_ACCESS_TOKEN;

  const providerApiKeys = new Map<string, string>();
  for (const [envName, providerId] of Object.entries(PROVIDER_ENV_MAP) as Array<
    [keyof typeof PROVIDER_ENV_MAP, string]
  >) {
    const value = source[envName]?.trim() ?? "";
    if (value) {
      providerApiKeys.set(providerId, value);
    }
  }
  for (const envName of STRIP_SECRET_ENV_NAMES) {
    delete targetProcessEnv[envName];
  }

  const rawAllowedCommands =
    source.COCO_PLUGIN_ALLOWED_COMMANDS ?? targetProcessEnv.COCO_PLUGIN_ALLOWED_COMMANDS;
  const pluginAllowedCommands =
    rawAllowedCommands !== undefined
      ? rawAllowedCommands
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : authMode === "local"
        ? ["shotgrid"]
        : [];
  const rawAllowedUrls =
    source.COCO_PLUGIN_ALLOWED_URLS ?? targetProcessEnv.COCO_PLUGIN_ALLOWED_URLS;
  const pluginAllowedUrls =
    rawAllowedUrls !== undefined
      ? rawAllowedUrls
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : authMode === "local"
        ? [...DEFAULT_LOCAL_PLUGIN_ALLOWED_URLS]
        : [];
  const rawCatalogDir =
    source.COCO_PLUGIN_CATALOG_DIR?.trim() || targetProcessEnv.COCO_PLUGIN_CATALOG_DIR?.trim();

  return {
    nodeEnv,
    port: Number(source.PORT ?? DEFAULT_PORT),
    dataDir: resolve(source.DATA_DIR ?? DEFAULT_DATA_DIR),
    webDistDir: resolve(source.WEB_DIST_DIR ?? DEFAULT_WEB_DIST_DIR),
    approvalTimeoutMs: Number(source.APPROVAL_TIMEOUT_MS ?? DEFAULT_APPROVAL_TIMEOUT_MS),
    shutdownTimeoutMs: Number(source.SHUTDOWN_TIMEOUT_MS ?? DEFAULT_SHUTDOWN_TIMEOUT_MS),
    authMode,
    authUserHeader: source.AUTH_USER_HEADER?.trim().toLowerCase() || DEFAULT_AUTH_USER_HEADER,
    authNameHeader: source.AUTH_NAME_HEADER?.trim().toLowerCase() || DEFAULT_AUTH_NAME_HEADER,
    authRolesHeader: source.AUTH_ROLES_HEADER?.trim().toLowerCase() || DEFAULT_AUTH_ROLES_HEADER,
    accessToken: rawToken || null,
    providerApiKeys,
    pluginAllowedCommands,
    pluginAllowedUrls,
    pluginCatalogDir: rawCatalogDir ? resolve(rawCatalogDir) : null,
  };
}
