import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AppError } from "./errors.js";
import type { ProviderInfo } from "./rpc/types.js";

export const ALLOWED_PROVIDER_ID = "deepseek" as const;

export interface ProviderController {
  list(): Promise<ProviderInfo[]>;
  setApiKey(providerId: string, apiKey: string): Promise<ProviderInfo[]>;
  logout(providerId: string): Promise<ProviderInfo[]>;
  dispose(): void;
}

export function createProviderController(options: {
  modelRuntime: ModelRuntime;
  saveKey?: (providerId: string, key: string | null) => Promise<void>;
  allowedProviderIds?: readonly string[];
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}): ProviderController {
  const { modelRuntime } = options;
  const allowedIds = options.allowedProviderIds ?? [ALLOWED_PROVIDER_ID];
  const allowedSet = new Set(allowedIds);

  const assertAllowed = (providerId: string) => {
    if (!allowedSet.has(providerId)) {
      const expected = allowedIds.length === 1 ? `the ${allowedIds[0]}` : allowedIds.join("/");
      throw new AppError("BAD_REQUEST", `Only ${expected} provider is supported`);
    }
  };

  const list = async (): Promise<ProviderInfo[]> => {
    const out: ProviderInfo[] = [];
    for (const id of allowedIds) {
      const provider = modelRuntime.getProvider(id);
      if (!provider) continue;
      out.push({
        providerId: id as ProviderInfo["providerId"],
        name: provider.name || id,
        configured: modelRuntime.hasConfiguredAuth(id),
        modelCount: modelRuntime.getModels(id).length,
      });
    }
    return out;
  };

  const setApiKey = async (providerId: string, apiKey: string): Promise<ProviderInfo[]> => {
    assertAllowed(providerId);
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", `${providerId} API key must not be empty`);
    }
    await options.saveKey?.(providerId, trimmed);
    await modelRuntime.setRuntimeApiKey(providerId, trimmed);
    await options.onProviderChanged?.(providerId);
    return list();
  };

  const logout = async (providerId: string): Promise<ProviderInfo[]> => {
    assertAllowed(providerId);
    await options.saveKey?.(providerId, null);
    await modelRuntime.removeRuntimeApiKey(providerId);
    await modelRuntime.logout(providerId);
    await options.onProviderChanged?.(providerId);
    return list();
  };

  return {
    list,
    setApiKey,
    logout,
    dispose: () => {},
  };
}
