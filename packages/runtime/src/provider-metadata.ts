import { z } from "zod";
import type { ApiProviderId, UsageProvider } from "./config.js";
import { AppError } from "./errors.js";
import type { ProviderInfo } from "./rpc/types.js";

const catalog = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const balance = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(
    z.object({
      currency: z.enum(["CNY", "USD"]),
      total_balance: decimal,
      granted_balance: decimal,
      topped_up_balance: decimal,
    }),
  ),
});
export interface ProviderSnapshot
  extends Pick<ProviderInfo, "balance" | "balanceError" | "modelError" | "unavailableReason"> {
  modelIds?: Set<string>;
}

const modelsUrl = {
  deepseek: "https://api.deepseek.com/models",
  openai: "https://api.openai.com/v1/models",
  anthropic: "https://api.anthropic.com/v1/models?limit=1000",
  mistral: "https://api.mistral.ai/v1/models",
  openrouter: "https://openrouter.ai/api/v1/key",
} satisfies Record<UsageProvider, string>;

export function providerError(id: ApiProviderId, status: number) {
  if (status === 401) return new AppError("UNAUTHORIZED", "API 密钥无效，请更换密钥。");
  if (status === 403) return new AppError("UNAUTHORIZED", "此密钥无权访问，请检查 API 权限。");
  if (id === "deepseek" && status === 402)
    return new AppError("BAD_REQUEST", "DeepSeek 余额不足，请充值后刷新。");
  if (status === 429) return new AppError("TOO_MANY_REQUESTS", "请求过于频繁，请稍后重试。");
  return undefined;
}

async function request(id: ApiProviderId, url: string, key: string, fetcher: typeof fetch) {
  try {
    const result = await fetcher(url, {
      headers:
        id === "anthropic"
          ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
          : { Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) {
      const issue = providerError(id, result.status);
      if (issue) throw issue;
      throw new Error();
    }
    return await result.json();
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("INTERNAL", "暂时无法连接提供方，请稍后重试。");
  }
}

// Verification never sends a prompt. An account can have valid auth but no readable balance.
export async function readProviderMetadata(
  id: UsageProvider,
  key: string,
  fetcher: typeof fetch,
  previous?: ProviderSnapshot,
): Promise<ProviderSnapshot> {
  const next: ProviderSnapshot = {};
  try {
    const result = await request(id, modelsUrl[id], key, fetcher);
    // OpenRouter's public catalog is not a key check. Keep Pi's native model IDs.
    if (id === "openrouter") {
      if (!z.object({ data: z.object({}) }).safeParse(result).success)
        throw new AppError("INTERNAL", "无法验证 OpenRouter 密钥。");
      return next;
    }
    const parsed = catalog.safeParse(result);
    if (!parsed.success) throw new AppError("INTERNAL", "无法读取模型列表。");
    next.modelIds = new Set(parsed.data.data.map((m) => m.id));
  } catch (err) {
    if (!previous || !(err instanceof AppError)) throw err;
    next.modelIds = previous.modelIds;
    next.modelError = err.message;
    if (err.code === "UNAUTHORIZED" || err.code === "BAD_REQUEST") {
      next.unavailableReason = err.message;
      if (previous.balance) {
        next.balance = previous.balance;
        next.balanceError = "余额未更新";
      }
      return next;
    }
    next.unavailableReason = previous.unavailableReason;
  }
  if (id !== "deepseek") return next;
  try {
    const parsed = balance.safeParse(
      await request(id, "https://api.deepseek.com/user/balance", key, fetcher),
    );
    if (!parsed.success) throw new AppError("INTERNAL", "无法读取账户余额。");
    next.balance = {
      available: parsed.data.is_available,
      observedAt: Date.now(),
      amounts: parsed.data.balance_infos.map((b) => ({
        currency: b.currency,
        total: b.total_balance,
        granted: b.granted_balance,
        toppedUp: b.topped_up_balance,
      })),
    };
    if (!next.balance.available) next.unavailableReason = providerError(id, 402)?.message;
  } catch (err) {
    if (!(err instanceof AppError) || (!previous && err.code === "UNAUTHORIZED")) throw err;
    next.balance = previous?.balance;
    next.balanceError = err.message;
    next.unavailableReason =
      err.code === "BAD_REQUEST" || err.code === "UNAUTHORIZED"
        ? err.message
        : previous?.unavailableReason;
  }
  return next;
}
