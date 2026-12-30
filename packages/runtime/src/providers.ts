import { randomUUID } from "node:crypto";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { apiProviderIds, isApiProvider } from "./config.js";
import { AppError } from "./errors.js";
import { type ProviderSnapshot, providerError, readProviderMetadata } from "./provider-metadata.js";
import type { ActiveModel, ModelInfo, ProviderInfo } from "./rpc/types.js";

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
  initialConnectionIds?: ReadonlyMap<string, string>;
  isInUse?: (id: string) => boolean;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}) {
  const { modelRuntime } = options;
  let disposed = false;
  const connections = new Map<string, string>();
  const changing = new Set<string>();
  const snapshots = new Map<string, ProviderSnapshot>();
  const refreshes = new Map<string, Promise<void>>();
  const fetcher = options.fetch ?? globalThis.fetch;
  // Legacy standalone bridge callers only supplied a preconfigured DeepSeek runtime.
  // The desktop always supplies an explicit map, including when it is empty.
  if (!options.initialConnectionIds && modelRuntime.hasConfiguredAuth("deepseek"))
    connections.set("deepseek", randomUUID());
  for (const [id, connection] of options.initialConnectionIds ?? []) {
    if (isApiProvider(id)) connections.set(id, connection);
  }
  function connectionId(id: string) {
    return !changing.has(id) && modelRuntime.hasConfiguredAuth(id)
      ? connections.get(id)
      : undefined;
  }
  function listModels(): ModelInfo[] {
    return apiProviderIds.flatMap((id) => {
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
          billing: "usage" as const,
          configured: !!current,
          connectionId: current,
          supportsThinking: Boolean(model.reasoning),
          thinkingLevels: getSupportedThinkingLevels(model),
        }));
    });
  }
  async function list(): Promise<ProviderInfo[]> {
    const models = listModels();
    return apiProviderIds.map((id) => {
      const current = connectionId(id);
      const snapshot = current ? snapshots.get(current) : undefined;
      return {
        providerId: id,
        balance: snapshot?.balance,
        balanceError: snapshot?.balanceError,
        modelError: snapshot?.modelError,
        unavailableReason: snapshot?.unavailableReason,
        name: modelRuntime.getProvider(id)?.name || id,
        billing: "usage",
        connectionId: current,
        configured: !!current,
        modelCount: models.filter((m) => m.provider === id).length,
      };
    });
  }
  async function refresh(id: string) {
    const current = connectionId(id);
    if (!current || !isApiProvider(id)) throw new AppError("BAD_REQUEST", "请先连接提供方。");
    let job = refreshes.get(current);
    if (!job) {
      job = (async () => {
        const key = (await modelRuntime.getAuth(id))?.auth.apiKey;
        if (!key || current !== connectionId(id)) return;
        const previous = snapshots.get(current);
        const next = await readProviderMetadata(id, key, fetcher, previous ?? {});
        if (current === connectionId(id) && snapshots.get(current) === previous)
          snapshots.set(current, next);
      })().finally(() => refreshes.delete(current));
      refreshes.set(current, job);
    }
    await job;
    return list();
  }

  async function changeKey(id: string, key: string | null, verify = false) {
    if (!isApiProvider(id))
      throw new AppError("BAD_REQUEST", `仅支持 ${apiProviderIds.join("、")}`);
    if (key === "") throw new AppError("BAD_REQUEST", "请输入 API 密钥");
    if (
      key &&
      ((id === "openai" && !key.startsWith("sk-")) ||
        (id === "anthropic" && !key.startsWith("sk-ant-api")))
    )
      throw new AppError("BAD_REQUEST", "请输入开发者 API 密钥，不支持订阅令牌。");
    if (changing.has(id) || options.isInUse?.(id))
      throw new AppError("CONFLICT", "连接正在使用，请先结束运行并处理队列。");
    changing.add(id);
    try {
      const snapshot = verify && key ? await readProviderMetadata(id, key, fetcher) : undefined;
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
      if (!selection?.connectionId || !isApiProvider(selection.provider) || !status)
        return fallback;
      const issue = providerError(selection.provider, status);
      if (!issue) return fallback;
      const id = selection.connectionId;
      if (status !== 429 && connectionId(selection.provider) === id) {
        snapshots.set(id, {
          ...snapshots.get(id),
          unavailableReason: issue.message,
          balanceError: snapshots.get(id)?.balance ? "余额未更新" : undefined,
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
