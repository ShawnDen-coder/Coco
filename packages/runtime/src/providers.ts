import { randomUUID } from "node:crypto";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AppError } from "./errors.js";
import type { ModelInfo, ProviderInfo } from "./rpc/types.js";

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
  initialConnectionId?: string;
  isInUse?: (id: string) => boolean;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}) {
  const { modelRuntime } = options;
  const connections = new Map<string, string>();
  const changing = new Set<string>();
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
      return modelRuntime.getModels(id).map((model) => ({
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
      return {
        providerId: id,
        name: modelRuntime.getProvider(id)?.name || id,
        billing,
        connectionId: current,
        configured: !!current,
        modelCount: modelRuntime.getModels(id).length,
      };
    });
  }
  async function changeKey(id: string, key: string | null) {
    if (!desktopProviders.some((provider) => provider.id === id))
      throw new AppError("BAD_REQUEST", `仅支持 ${desktopProviders.map((p) => p.id).join("、")}`);
    if (key === "") throw new AppError("BAD_REQUEST", "请输入 API 密钥");
    if (changing.has(id) || options.isInUse?.(id))
      throw new AppError("CONFLICT", "连接正在使用，请先结束运行并处理队列。");
    changing.add(id);
    try {
      const nextId = randomUUID();
      await options.saveKey?.(id, key, nextId);
      // Once persistence commits, never let the old selection use a replacement credential.
      connections.delete(id);
      if (key === null) {
        await modelRuntime.removeRuntimeApiKey(id);
        await modelRuntime.logout(id);
      } else {
        await modelRuntime.setRuntimeApiKey(id, key);
        connections.set(id, nextId);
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
    connectionId,
    setApiKey: (id: string, key: string) => changeKey(id, key.trim()),
    logout: (id: string) => changeKey(id, null),
    dispose() {
      connections.clear();
    },
  };
}
