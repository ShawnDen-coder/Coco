import { randomUUID } from "node:crypto";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { type DeepSeekSnapshot, deepSeekError, readDeepSeek } from "./deepseek.js";
import { AppError } from "./errors.js";
import type { ActiveModel, ModelInfo, ProviderInfo } from "./rpc/types.js";

// A Pi provider being installed is not permission to use its credentials or billing route.
const desktopProviders = [{ id: "deepseek", billing: "usage" }] as const;
export type SaveKey = (
  providerId: string,
  key: string | null,
  connectionId: string,
) => Promise<void>;
export type ProviderController = ReturnType<typeof createProviderController>;

export function createProviderController(options: {
  modelRuntime: ModelRuntime;
  saveKey?: SaveKey;
  fetch?: typeof fetch;
  initialConnectionId?: string;
  isInUse?: (id: string) => boolean;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}) {
  const { modelRuntime } = options;
  let disposed = false;
  const connections = new Map<string, string>();
  const changing = new Set<string>();
  const snapshots = new Map<string, DeepSeekSnapshot>();
  const refreshes = new Map<string, Promise<void>>();
  const fetcher = options.fetch ?? globalThis.fetch;
  for (const { id } of desktopProviders) {
    if (modelRuntime.hasConfiguredAuth(id))
      connections.set(id, options.initialConnectionId ?? randomUUID());
  }
  function connectionId(id: string) {
    return !changing.has(id) && modelRuntime.hasConfiguredAuth(id)
      ? connections.get(id)
      : undefined;
  }
  function listModels(): ModelInfo[] {
    return desktopProviders.flatMap(({ id, billing }) => {
      const current = connectionId(id);
      const snapshot = current ? snapshots.get(current) : undefined;
      return modelRuntime
        .getModels(id)
        .filter((model) => !snapshot?.modelIds || snapshot.modelIds.has(model.id))
        .map((model) => ({
          unavailableReason: snapshot?.unavailableReason,
          provider: id,
          modelId: model.id,
          label: model.name || model.id,
          billing,
          configured: !!current,
          connectionId: current,
          supportsThinking: Boolean(model.reasoning),
          thinkingLevels: getSupportedThinkingLevels(model),
        }));
    });
  }
  async function list(): Promise<ProviderInfo[]> {
    return desktopProviders.map(({ id, billing }) => {
      const current = connectionId(id);
      const snapshot = current ? snapshots.get(current) : undefined;
      return {
        providerId: id,
        balance: snapshot?.balance,
        balanceError: snapshot?.balanceError,
        modelError: snapshot?.modelError,
        unavailableReason: snapshot?.unavailableReason,
        name: modelRuntime.getProvider(id)?.name || id,
        billing,
        connectionId: current,
        configured: !!current,
        modelCount: listModels().filter((m) => m.provider === id).length,
      };
    });
  }
  async function refresh(id: string) {
    const current = connectionId(id);
    if (!current || id !== "deepseek") throw new AppError("BAD_REQUEST", "请先连接提供方。");
    let job = refreshes.get(current);
    if (!job) {
      job = (async () => {
        const key = (await modelRuntime.getAuth(id))?.auth.apiKey;
        if (!key || current !== connectionId(id)) return;
        const previous = snapshots.get(current);
        const next = await readDeepSeek(key, fetcher, previous ?? {});
        if (current === connectionId(id) && snapshots.get(current) === previous)
          snapshots.set(current, next);
      })().finally(() => refreshes.delete(current));
      refreshes.set(current, job);
    }
    await job;
    return list();
  }

  async function changeKey(id: string, key: string | null, verify = false) {
    if (!desktopProviders.some((provider) => provider.id === id))
      throw new AppError("BAD_REQUEST", `仅支持 ${desktopProviders.map((p) => p.id).join("、")}`);
    if (key === "") throw new AppError("BAD_REQUEST", "请输入 API 密钥");
    if (changing.has(id) || options.isInUse?.(id))
      throw new AppError("CONFLICT", "连接正在使用，请先结束运行并处理队列。");
    changing.add(id);
    try {
      const snapshot = verify && key ? await readDeepSeek(key, fetcher) : undefined;
      if (disposed) throw new AppError("CONFLICT", "运行时已关闭。");
      const nextId = randomUUID();
      await options.saveKey?.(id, key, nextId);
      // Once persistence commits, never let the old selection use a replacement credential.
      const oldId = connections.get(id);
      if (oldId) snapshots.delete(oldId);
      connections.delete(id);
      if (key === null) {
        await modelRuntime.removeRuntimeApiKey(id);
        await modelRuntime.logout(id);
      } else {
        await modelRuntime.setRuntimeApiKey(id, key);
        connections.set(id, nextId);
        if (snapshot) snapshots.set(nextId, snapshot);
      }
    } finally {
      changing.delete(id);
    }
    await options.onProviderChanged?.(id);
    return list();
  }
  return {
    list,
    listModels,
    recordFailure(selection: ActiveModel | null, status?: number) {
      const fallback = "模型请求失败。请检查连接和模型权限后重试。";
      if (!selection?.connectionId || selection.provider !== "deepseek" || !status) return fallback;
      const issue = deepSeekError(status);
      if (!issue) return fallback;
      const id = selection.connectionId;
      if (status !== 429 && connectionId(selection.provider) === id) {
        snapshots.set(id, {
          ...snapshots.get(id),
          unavailableReason: issue.message,
          balanceError: "余额未更新",
        });
      }
      return issue.message;
    },
    connectionId,
    refresh,
    setApiKey: (id: string, key: string, verify = false) => changeKey(id, key.trim(), verify),
    logout: (id: string) => changeKey(id, null),
    dispose() {
      disposed = true;
      connections.clear();
      snapshots.clear();
    },
  };
}
