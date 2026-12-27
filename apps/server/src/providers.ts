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

function assertAllowedProvider(
  providerId: string,
): asserts providerId is typeof ALLOWED_PROVIDER_ID {
  if (providerId !== ALLOWED_PROVIDER_ID) {
    throw new AppError("BAD_REQUEST", `Only the ${ALLOWED_PROVIDER_ID} provider is supported`);
  }
}

export function createProviderController(options: {
  modelRuntime: ModelRuntime;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}): ProviderController {
  const { modelRuntime } = options;

  const list = async (): Promise<ProviderInfo[]> => {
    const provider = modelRuntime.getProvider(ALLOWED_PROVIDER_ID);
    if (!provider) return [];
    return [
      {
        providerId: ALLOWED_PROVIDER_ID,
        name: provider.name || "DeepSeek",
        configured: modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID),
        modelCount: modelRuntime.getModels(ALLOWED_PROVIDER_ID).length,
      },
    ];
  };

  const setApiKey = async (providerId: string, apiKey: string): Promise<ProviderInfo[]> => {
    assertAllowedProvider(providerId);
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "DeepSeek API key must not be empty");
    }
    await modelRuntime.setRuntimeApiKey(ALLOWED_PROVIDER_ID, trimmed);
    await options.onProviderChanged?.(ALLOWED_PROVIDER_ID);
    return list();
  };

  const logout = async (providerId: string): Promise<ProviderInfo[]> => {
    assertAllowedProvider(providerId);
    await modelRuntime.logout(ALLOWED_PROVIDER_ID);
    await options.onProviderChanged?.(ALLOWED_PROVIDER_ID);
    return list();
  };

  return {
    list,
    setApiKey,
    logout,
    dispose: () => {},
  };
}
