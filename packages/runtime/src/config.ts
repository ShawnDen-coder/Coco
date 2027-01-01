import { resolve } from "node:path";
import { DEFAULT_APPROVAL_TIMEOUT_MS } from "./constants.js";
import type { PluginCipher } from "./domain/plugin-connections.js";
import type { GatewayConnectionConfig } from "./gateway-presets.js";

export {
  GATEWAY_PRESET_IDS,
  GATEWAY_PRESETS,
  GATEWAY_PROTOCOLS,
  type GatewayConnectionConfig,
  GatewayConnectionConfigSchema,
  type GatewayModelConfig,
  type GatewayPreset,
  type GatewayPresetId,
  type GatewayProtocol,
  getGatewayPreset,
  isGatewayProviderId,
} from "./gateway-presets.js";

// Shared allowlist for encrypted credentials and Pi API-key connections.
const usageProviders = ["deepseek", "openai", "anthropic", "mistral", "openrouter"] as const;
export type UsageProvider = (typeof usageProviders)[number];
const planProviders = [
  "kimi-coding",
  "qwen-token-plan-individual-cn",
  "qwen-token-plan-cn",
  "qwen-token-plan-individual",
  "qwen-token-plan",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-sgp",
  "xiaomi-token-plan-ams",
  "opencode-go",
  "zai",
  "zai-coding-cn",
] as const;
export const apiProviderIds = [...usageProviders, ...planProviders] as const;
export function usesPlanKey(id: ApiProviderId): id is (typeof planProviders)[number] {
  return planProviders.some((p) => p === id);
}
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
  "AZURE_OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEBUDDY_API_KEY",
  "CODEBUDDY_AUTH_TOKEN",
  "COHERE_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "HF_TOKEN",
  "HUGGINGFACE_API_KEY",
  "HUGGINGFACEHUB_API_TOKEN",
  "MOONSHOT_API_KEY",
  "MINIMAX_API_KEY",
  "DASHSCOPE_API_KEY",
  "NVIDIA_API_KEY",
  "BASETEN_API_KEY",
  "CEREBRAS_API_KEY",
  "VERCEL_AI_GATEWAY_API_KEY",
  "CLOUDFLARE_API_TOKEN",
  "REPLICATE_API_TOKEN",
  "OPENROUTER_API_KEY",
  "OPENCODE_API_KEY",
  "KIMI_API_KEY",
  "ZAI_API_KEY",
  "ZAI_CODING_CN_API_KEY",
  "QWEN_TOKEN_PLAN_API_KEY",
  "QWEN_TOKEN_PLAN_CN_API_KEY",
  "QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY",
  "QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY",
  "QWEN_TOKEN_PLAN_TEAM_API_KEY",
  "QWEN_TOKEN_PLAN_TEAM_CN_API_KEY",
  "XIAOMI_TOKEN_PLAN_CN_API_KEY",
  "XIAOMI_TOKEN_PLAN_AMS_API_KEY",
  "XIAOMI_TOKEN_PLAN_SGP_API_KEY",
  "XAI_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "DEEPSEEK_API_KEY",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
] as const;

export function stripSecrets(env: NodeJS.ProcessEnv) {
  delete env.COCO_ACCESS_TOKEN;
  delete env.COCO_EVAL_API_KEY;
  // A terminal launching Coco may itself be a Pi session. Do not pass its CLI
  // configuration, identifiers or extension-specific environment to the utility process.
  for (const key of Object.keys(env))
    if (/^PI_/i.test(key) && key !== "PI_OFFLINE") delete env[key];
  for (const name of STRIP_SECRET_ENV_NAMES) delete env[name];
}

export interface RuntimeConfig {
  /** Desktop control channel, never part of renderer RPC. */
  pluginCipher?: PluginCipher;
  dataDir: string;
  pluginCatalogDir?: string;
  onDevelopmentPluginsChanged?: (error?: string) => void;
  pluginAllowedCommands: string[];
  pluginAllowedUrls: string[];
  providerApiKeys: Map<string, string>;
  openAuthorizationUrl?: (url: string) => void;
  chatGPTProfile?: string;
  providerConnectionIds?: ReadonlyMap<string, string>;
  gatewayConnections?: GatewayConnectionConfig[];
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
    pluginAllowedCommands: list(source.COCO_PLUGIN_ALLOWED_COMMANDS ?? ""),
    pluginAllowedUrls: list(source.COCO_PLUGIN_ALLOWED_URLS ?? ""),
    approvalTimeoutMs:
      Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647
        ? timeout
        : DEFAULT_APPROVAL_TIMEOUT_MS,
    providerApiKeys,
  };
}
