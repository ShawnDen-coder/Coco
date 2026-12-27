import { resolve } from "node:path";

export const PROVIDER_ENV_MAP = {
  ANTHROPIC_API_KEY: "anthropic",
  OPENAI_API_KEY: "openai",
  GEMINI_API_KEY: "google",
  GOOGLE_API_KEY: "google",
  OPENROUTER_API_KEY: "openrouter",
  XAI_API_KEY: "xai",
  GROQ_API_KEY: "groq",
  MISTRAL_API_KEY: "mistral",
  DEEPSEEK_API_KEY: "deepseek",
  TOGETHER_API_KEY: "together",
  FIREWORKS_API_KEY: "fireworks",
} as const;

export interface ServerConfig {
  port: number;
  dataDir: string;
  webDistDir: string;
  approvalTimeoutMs: number;
  shutdownTimeoutMs: number;
  accessToken: string;
  providerApiKeys: Map<string, string>;
}

/**
 * Reads varlock-validated ENV values, stores secrets in the returned config object,
 * and deletes all sensitive keys from `targetProcessEnv` so spawned shell tools
 * never inherit credentials.
 */
export function loadAndStripEnv(
  source: Record<string, unknown>,
  targetProcessEnv: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const accessToken =
    typeof source.COCO_ACCESS_TOKEN === "string" ? source.COCO_ACCESS_TOKEN.trim() : "";
  if (!accessToken) {
    throw new Error("COCO_ACCESS_TOKEN is required");
  }

  delete targetProcessEnv.COCO_ACCESS_TOKEN;

  const providerApiKeys = new Map<string, string>();
  for (const [envName, providerId] of Object.entries(PROVIDER_ENV_MAP)) {
    const raw = source[envName];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (value) {
      providerApiKeys.set(providerId, value);
    }
    delete targetProcessEnv[envName];
  }

  return {
    port: Number(source.PORT ?? 3000),
    dataDir: resolve(String(source.DATA_DIR ?? "./.data")),
    webDistDir: resolve(String(source.WEB_DIST_DIR ?? "../web/dist")),
    approvalTimeoutMs: Number(source.APPROVAL_TIMEOUT_MS ?? 600_000),
    shutdownTimeoutMs: Number(source.SHUTDOWN_TIMEOUT_MS ?? 15_000),
    accessToken,
    providerApiKeys,
  };
}
