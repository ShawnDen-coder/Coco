import { resolve } from "node:path";
import { DEFAULT_APPROVAL_TIMEOUT_MS } from "./constants.js";

// Shared allowlist for encrypted credentials and Pi API-key connections.
export const apiProviderIds = ["deepseek", "openai", "anthropic", "mistral"] as const;
export type ApiProviderId = (typeof apiProviderIds)[number];
export function isApiProvider(id: string): id is ApiProviderId {
  return apiProviderIds.some((provider) => provider === id);
}

export const PROVIDER_ENV_MAP = {
  DEEPSEEK_API_KEY: "deepseek",
} as const;

// Always strip common LLM provider secrets from process.env so spawned shell tools
// never inherit unrelated host credentials.
const STRIP_SECRET_ENV_NAMES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "ANTHROPIC_FEDERATION_RULE_ID",
  "ANTHROPIC_IDENTITY_TOKEN_FILE",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEBUDDY_API_KEY",
  "CODEBUDDY_AUTH_TOKEN",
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

export function stripSecrets(env: NodeJS.ProcessEnv) {
  delete env.COCO_ACCESS_TOKEN;
  for (const name of STRIP_SECRET_ENV_NAMES) delete env[name];
}
export const DEFAULT_LOCAL_PLUGIN_ALLOWED_URLS = [
  "https://api.open-meteo.com/",
  "https://geocoding-api.open-meteo.com/",
] as const;

export interface RuntimeConfig {
  dataDir: string;
  pluginCatalogDir?: string;
  onDevelopmentPluginsChanged?: (error?: string) => void;
  pluginAllowedCommands: string[];
  pluginAllowedUrls: string[];
  providerApiKeys: Map<string, string>;
  providerConnectionIds?: ReadonlyMap<string, string>;
  approvalTimeoutMs: number;
}
export function loadAndStripEnv(
  source: {
    DATA_DIR: string;
    DEEPSEEK_API_KEY?: string;
    COCO_PLUGIN_CATALOG_DIR?: string;
    COCO_PLUGIN_ALLOWED_COMMANDS?: string;
    COCO_PLUGIN_ALLOWED_URLS?: string;
    APPROVAL_TIMEOUT_MS?: number | string;
  },
  target: NodeJS.ProcessEnv = process.env,
): RuntimeConfig {
  const providerApiKeys = new Map<string, string>();
  for (const [key, id] of Object.entries(PROVIDER_ENV_MAP)) {
    const value = source[key as keyof typeof PROVIDER_ENV_MAP]?.trim();
    if (value) providerApiKeys.set(id, value);
  }
  stripSecrets(target);
  const list = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const timeout = Number(source.APPROVAL_TIMEOUT_MS);
  return {
    dataDir: resolve(source.DATA_DIR),
    pluginCatalogDir: source.COCO_PLUGIN_CATALOG_DIR,
    pluginAllowedCommands: list(source.COCO_PLUGIN_ALLOWED_COMMANDS ?? "shotgrid"),
    pluginAllowedUrls:
      source.COCO_PLUGIN_ALLOWED_URLS === undefined
        ? [...DEFAULT_LOCAL_PLUGIN_ALLOWED_URLS]
        : list(source.COCO_PLUGIN_ALLOWED_URLS),
    approvalTimeoutMs:
      Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647
        ? timeout
        : DEFAULT_APPROVAL_TIMEOUT_MS,
    providerApiKeys,
  };
}
