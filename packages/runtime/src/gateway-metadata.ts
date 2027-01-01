import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { GatewayModelConfig, GatewayProtocol } from "./gateway-presets.js";
import { isGatewayProviderId } from "./gateway-presets.js";

const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_TOKENS = 8_192;

const RawGatewayModelSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    display_name: z.string().trim().min(1).optional(),
    context_length: z.number().int().positive().optional(),
    context_window: z.number().int().positive().optional(),
    max_output_tokens: z.number().int().positive().optional(),
    max_tokens: z.number().int().positive().optional(),
    reasoning: z.boolean().optional(),
    supports_reasoning: z.boolean().optional(),
  })
  .passthrough();

const RawGatewayCatalogSchema = z.union([
  z.object({ data: z.array(RawGatewayModelSchema) }),
  z.object({ models: z.array(RawGatewayModelSchema) }),
]);

export function classifyGatewayHttpStatus(status: number): AppError | undefined {
  if (status === 401 || status === 403) {
    return new AppError("UNAUTHORIZED", "网关鉴权失败，请检查 API 密钥或代理访问权限。");
  }
  if (status === 404) {
    return new AppError(
      "NOT_FOUND",
      "未找到网关接口（404），请检查地址、协议或模型 ID；如网关未提供模型列表接口，可在高级设置中手动填写。",
    );
  }
  if (status === 429) {
    return new AppError("TOO_MANY_REQUESTS", "网关请求过于频繁，请稍后重试。");
  }
  if (status === 502 || status === 503 || status === 504) {
    return new AppError(
      "INTERNAL",
      "网关或上游服务暂不可用。如为本机网关且开启了系统代理，请将 127.0.0.1 加入绕过列表。",
    );
  }
  return undefined;
}

export function classifyGatewayNetworkError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const record = err as { name?: string; code?: string; cause?: { code?: string } } | undefined;
  const code = record?.cause?.code ?? record?.code;
  if (record?.name === "TimeoutError" || record?.name === "AbortError") {
    return new AppError("INTERNAL", "连接网关超时，请确认服务响应正常后重试。");
  }
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "ECONNRESET") {
    return new AppError("INTERNAL", "无法连接网关服务，请确认服务已启动且地址与端口正确。");
  }
  return new AppError("INTERNAL", "无法连接网关服务，请确认地址正确且服务已启动。");
}

export async function probeGatewayModels(input: {
  probeModelsUrl: string;
  protocol: GatewayProtocol;
  apiKey?: string;
  fetcher: typeof fetch;
  signal?: AbortSignal;
}): Promise<GatewayModelConfig[]> {
  const headers: Record<string, string> = {};
  const token = input.apiKey?.trim();
  if (input.protocol === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    if (token) headers["x-api-key"] = token;
  } else if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const timeout = AbortSignal.timeout(10_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await input.fetcher(input.probeModelsUrl, {
      headers,
      redirect: "error",
      signal,
    });
  } catch (err) {
    throw classifyGatewayNetworkError(err);
  }
  if (!response.ok) {
    throw (
      classifyGatewayHttpStatus(response.status) ??
      new AppError("INTERNAL", `无法读取网关模型列表（HTTP ${response.status}）。`)
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new AppError("INTERNAL", "网关模型列表返回格式无效，请检查接口地址或手动填写模型。");
  }
  const parsed = RawGatewayCatalogSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError("INTERNAL", "无法解析网关模型列表，请在高级设置中手动填写模型。");
  }
  const items = "data" in parsed.data ? parsed.data.data : parsed.data.models;
  const seen = new Set<string>();
  const models: GatewayModelConfig[] = [];
  for (const item of items) {
    const id = item.id ?? item.name;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const contextWindow = item.context_window ?? item.context_length;
    const maxTokens = item.max_output_tokens ?? item.max_tokens;
    const reasoning = item.reasoning ?? item.supports_reasoning;
    const displayName = item.display_name ?? item.name;
    models.push({
      id,
      ...(displayName && displayName !== id ? { name: displayName } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      ...(reasoning !== undefined ? { reasoning } : {}),
      source: "reported",
    });
  }
  return models;
}

function findKnownCapabilities(modelRuntime: ModelRuntime, modelId: string) {
  const normalized = modelId.trim().toLowerCase();
  const slashIndex = normalized.indexOf("/");
  const bare = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const candidates = modelRuntime.getModels().filter((m) => !isGatewayProviderId(m.provider));
  return (
    candidates.find((m) => m.id.toLowerCase() === normalized) ??
    candidates.find((m) => m.id.toLowerCase() === bare)
  );
}

/**
 * Merges discovered and manual model entries, inferring only capability fields
 * (never endpoint, credentials, or billing) from Pi's known model catalog.
 */
export function buildGatewayPiModels(
  discovered: readonly GatewayModelConfig[],
  manual: readonly GatewayModelConfig[],
  protocol: GatewayProtocol,
  modelRuntime: ModelRuntime,
) {
  const merged = new Map<string, GatewayModelConfig>();
  for (const item of discovered) merged.set(item.id, item);
  for (const item of manual) {
    const prev = merged.get(item.id);
    merged.set(item.id, {
      ...prev,
      ...item,
      source: "manual",
    });
  }
  return Array.from(merged.values(), (entry) => {
    const known = findKnownCapabilities(modelRuntime, entry.id);
    const contextWindow = entry.contextWindow ?? known?.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
    const maxTokens = Math.min(
      entry.maxTokens ?? known?.maxTokens ?? DEFAULT_MAX_TOKENS,
      contextWindow,
    );
    const reasoning = entry.reasoning ?? (known ? Boolean(known.reasoning) : false);
    const input: ("text" | "image")[] = entry.input ?? known?.input ?? ["text"];
    return {
      type: "chat" as const,
      id: entry.id,
      name: entry.name ?? entry.id,
      api: protocol,
      input,
      reasoning,
      contextWindow,
      maxTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
  });
}
