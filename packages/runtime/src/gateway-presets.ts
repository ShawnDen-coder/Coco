import { z } from "zod";
import { AppError } from "./errors.js";

export const GATEWAY_PROTOCOLS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
] as const;

export const GatewayProtocolSchema = z.enum(GATEWAY_PROTOCOLS);
export type GatewayProtocol = z.infer<typeof GatewayProtocolSchema>;

export const GATEWAY_PRESET_IDS = ["magpie", "cc-switch", "custom"] as const;
export const GatewayPresetIdSchema = z.enum(GATEWAY_PRESET_IDS);
export type GatewayPresetId = z.infer<typeof GatewayPresetIdSchema>;

export interface GatewayPreset {
  readonly presetId: GatewayPresetId;
  readonly name: string;
  readonly description: string;
  readonly defaultBaseUrl: string;
  readonly protocols: readonly GatewayProtocol[];
  readonly defaultProtocol: GatewayProtocol;
  readonly authMode: "optional" | "required";
  readonly defaultToken?: string;
  readonly apiKeyPlaceholder: string;
  readonly modelIdHint?: string;
  readonly docsUrl?: string;
}

/**
 * Declarative registry of supported gateway-style AI providers.
 * Adding a new compatible local/remote gateway only requires adding an entry here.
 */
export const GATEWAY_PRESETS: readonly GatewayPreset[] = [
  {
    presetId: "magpie",
    name: "Magpie",
    description: "连接本机 Magpie 网关，统一路由多个上游模型。",
    defaultBaseUrl: "http://127.0.0.1:3425/v1",
    protocols: ["openai-completions", "openai-responses", "anthropic-messages"],
    defaultProtocol: "openai-completions",
    authMode: "optional",
    defaultToken: "magpie-coco",
    apiKeyPlaceholder: "可选，默认 magpie-coco",
    modelIdHint: "provider/model",
    docsUrl: "https://usemagpie.ai",
  },
  {
    presetId: "cc-switch",
    name: "CC Switch",
    description: "连接本机 CC Switch 本地代理服务。",
    defaultBaseUrl: "http://127.0.0.1:15721",
    protocols: ["anthropic-messages", "openai-completions"],
    defaultProtocol: "anthropic-messages",
    authMode: "optional",
    apiKeyPlaceholder: "可选",
    docsUrl: "https://github.com/farion1231/cc-switch",
  },
  {
    presetId: "custom",
    name: "自定义网关",
    description: "连接兼容 OpenAI 或 Anthropic 协议的本地或远程网关。",
    defaultBaseUrl: "",
    protocols: ["openai-completions", "openai-responses", "anthropic-messages"],
    defaultProtocol: "openai-completions",
    authMode: "optional",
    apiKeyPlaceholder: "可选",
  },
] as const;

export function getGatewayPreset(presetId: string): GatewayPreset | undefined {
  return GATEWAY_PRESETS.find((preset) => preset.presetId === presetId);
}

const GATEWAY_PROVIDER_ID_RE = /^gw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isGatewayProviderId(id: string): boolean {
  return GATEWAY_PROVIDER_ID_RE.test(id);
}

export const GatewayModelConfigSchema = z.object({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200).optional(),
  contextWindow: z.number().int().positive().max(10_000_000).optional(),
  maxTokens: z.number().int().positive().max(1_000_000).optional(),
  reasoning: z.boolean().optional(),
  input: z
    .array(z.enum(["text", "image"]))
    .min(1)
    .optional(),
  source: z.enum(["reported", "inferred", "default", "manual"]).optional(),
});
export type GatewayModelConfig = z.infer<typeof GatewayModelConfigSchema>;

export const GatewayConnectionConfigSchema = z.object({
  providerId: z.string().refine(isGatewayProviderId, "Invalid gateway provider ID"),
  presetId: GatewayPresetIdSchema,
  name: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().min(1).max(512),
  protocol: GatewayProtocolSchema,
  modelsUrl: z.string().trim().min(1).max(512).optional(),
  allowInsecureHttp: z.boolean().optional(),
  apiKey: z.string().max(4096).optional(),
  manualModels: z.array(GatewayModelConfigSchema).max(500).optional(),
  cachedModels: z.array(GatewayModelConfigSchema).max(1000).optional(),
  cachedAt: z.number().nonnegative().optional(),
  connectionId: z.string().min(1).max(128),
});
export type GatewayConnectionConfig = z.infer<typeof GatewayConnectionConfigSchema>;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return LOOPBACK_HOSTS.has(lower);
}

export function normalizeGatewayUrl(
  rawUrl: string,
  options: { allowInsecureHttp?: boolean; allowQuery?: boolean } = {},
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new AppError("BAD_REQUEST", "请输入网关地址。");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError("BAD_REQUEST", "网关地址格式无效，请输入完整的 http:// 或 https:// 地址。");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError("BAD_REQUEST", "网关地址仅支持 http:// 或 https:// 协议。");
  }
  if (parsed.username || parsed.password) {
    throw new AppError("BAD_REQUEST", "网关地址不能包含用户名或密码，请使用 API 密钥字段。");
  }
  if (parsed.hash) {
    throw new AppError("BAD_REQUEST", "网关地址不能包含 # 片段。");
  }
  if (!options.allowQuery && parsed.search) {
    throw new AppError("BAD_REQUEST", "网关 Base URL 不能包含查询参数。");
  }
  if (
    parsed.protocol === "http:" &&
    !isLoopbackHostname(parsed.hostname) &&
    !options.allowInsecureHttp
  ) {
    throw new AppError(
      "BAD_REQUEST",
      "非本机地址默认要求使用 HTTPS。如确需连接局域网 HTTP 网关，请先开启「允许非本机 HTTP」。",
    );
  }
  const normalized = parsed.toString().replace(/\/+$/, "");
  return normalized;
}

/**
 * Resolves the exact baseUrl expected by Pi's SDK transport and the matching
 * catalog probe URL without creating double `/v1/v1` segments.
 */
export function resolveGatewayEndpoints(input: {
  baseUrl: string;
  protocol: GatewayProtocol;
  modelsUrl?: string;
  allowInsecureHttp?: boolean;
}): { normalizedBaseUrl: string; runtimeBaseUrl: string; probeModelsUrl: string } {
  const normalizedBaseUrl = normalizeGatewayUrl(input.baseUrl, {
    allowInsecureHttp: input.allowInsecureHttp,
  });
  const withoutTrailingV1 = normalizedBaseUrl.replace(/\/v1$/i, "");
  const runtimeBaseUrl =
    input.protocol === "anthropic-messages" ? withoutTrailingV1 : normalizedBaseUrl;
  const probeModelsUrl = input.modelsUrl
    ? normalizeGatewayUrl(input.modelsUrl, {
        allowInsecureHttp: input.allowInsecureHttp,
        allowQuery: true,
      })
    : input.protocol === "anthropic-messages"
      ? `${withoutTrailingV1}/v1/models`
      : `${normalizedBaseUrl}/models`;
  return { normalizedBaseUrl, runtimeBaseUrl, probeModelsUrl };
}

export function parseManualModelList(text: string): GatewayModelConfig[] {
  const seen = new Set<string>();
  const models: GatewayModelConfig[] = [];
  for (const part of text.split(/[\r\n,]+/)) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, source: "manual" });
  }
  return models;
}

/**
 * True when changing from `prev` to `next` alters where requests go or which
 * credentials/protocol are used, requiring a new `connectionId`.
 */
export function gatewayBindingChanged(
  prev: GatewayConnectionConfig,
  next: {
    baseUrl: string;
    protocol: GatewayProtocol;
    apiKey?: string;
    modelsUrl?: string;
  },
): boolean {
  return (
    prev.baseUrl !== next.baseUrl ||
    prev.protocol !== next.protocol ||
    (prev.apiKey ?? "") !== (next.apiKey ?? "") ||
    (prev.modelsUrl ?? "") !== (next.modelsUrl ?? "")
  );
}
