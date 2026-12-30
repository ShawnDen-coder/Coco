import { z } from "zod";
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
export interface DeepSeekSnapshot
  extends Pick<ProviderInfo, "balance" | "balanceError" | "modelError" | "unavailableReason"> {
  modelIds?: Set<string>;
}

export function deepSeekError(status: number) {
  if (status === 401) return new AppError("UNAUTHORIZED", "DeepSeek API 密钥无效，请更换密钥。");
  if (status === 402) return new AppError("BAD_REQUEST", "DeepSeek 余额不足，请充值后刷新。");
  if (status === 429) return new AppError("TOO_MANY_REQUESTS", "请求过于频繁，请稍后重试。");
  return undefined;
}

async function request(path: "models" | "user/balance", key: string, fetcher: typeof fetch) {
  try {
    const result = await fetcher(`https://api.deepseek.com/${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) {
      const issue = deepSeekError(result.status);
      if (issue) throw issue;
      throw new Error();
    }
    return await result.json();
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("INTERNAL", "暂时无法连接 DeepSeek，请稍后重试。");
  }
}

// Verification never sends a prompt. An account can have valid auth but no readable balance.
export async function readDeepSeek(
  key: string,
  fetcher: typeof fetch,
  previous?: DeepSeekSnapshot,
): Promise<DeepSeekSnapshot> {
  const next: DeepSeekSnapshot = {};
  try {
    const parsed = catalog.safeParse(await request("models", key, fetcher));
    if (!parsed.success) throw new AppError("INTERNAL", "无法读取 DeepSeek 模型列表。");
    next.modelIds = new Set(parsed.data.data.map((m) => m.id));
  } catch (err) {
    if (!previous || !(err instanceof AppError)) throw err;
    next.modelIds = previous.modelIds;
    next.modelError = err.message;
    if (err.code === "UNAUTHORIZED" || err.code === "BAD_REQUEST") {
      next.unavailableReason = err.message;
      next.balance = previous.balance;
      next.balanceError = "余额未更新";
      return next;
    }
    next.unavailableReason = previous.unavailableReason;
  }
  try {
    const parsed = balance.safeParse(await request("user/balance", key, fetcher));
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
    if (!next.balance.available) next.unavailableReason = deepSeekError(402)?.message;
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
