import { resolve } from "node:path";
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

export type RawServerEnv = {
  NODE_ENV?: string;
  COCO_ACCESS_TOKEN?: string;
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
  accessToken: string | null;
  providerApiKeys: Map<string, string>;
}

/**
 * Reads varlock-validated ENV values, stores secrets in the returned config object,
 * and deletes all sensitive keys from `targetProcessEnv` so spawned shell tools
 * never inherit credentials.
 *
 * Only `DEEPSEEK_API_KEY` is loaded into Pi `ModelRuntime`. In production,
 * `COCO_ACCESS_TOKEN` is mandatory; in development/test, omitting it disables auth.
 */
export function loadAndStripEnv(
  source: RawServerEnv,
  targetProcessEnv: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const nodeEnv = (source.NODE_ENV?.trim() || "development").toLowerCase();
  const rawToken = source.COCO_ACCESS_TOKEN?.trim() ?? "";
  if (nodeEnv === "production" && !rawToken) {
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

  return {
    nodeEnv,
    port: Number(source.PORT ?? 3000),
    dataDir: resolve(source.DATA_DIR ?? "./.data"),
    webDistDir: resolve(source.WEB_DIST_DIR ?? "../web/dist"),
    approvalTimeoutMs: Number(source.APPROVAL_TIMEOUT_MS ?? 600_000),
    shutdownTimeoutMs: Number(source.SHUTDOWN_TIMEOUT_MS ?? 15_000),
    accessToken: rawToken || null,
    providerApiKeys,
  };
}
