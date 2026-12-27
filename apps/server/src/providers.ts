import { randomUUID } from "node:crypto";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AppError, toErrorMessage } from "./errors.js";
import type { OAuthLoginState, OAuthPromptView, ProviderInfo } from "./rpc/types.js";

const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const FEATURED_ORDER = [
  "openai-codex",
  "google-ai-ultra",
  "openai",
  "google",
  "anthropic",
  "github-copilot",
  "openrouter",
  "deepseek",
  "xai",
  "kimi-coding",
];

interface ActiveLogin {
  state: OAuthLoginState;
  abortController: AbortController;
  timer: NodeJS.Timeout;
  resolvePrompt?: (value: string) => void;
  rejectPrompt?: (err: Error) => void;
}

export interface ProviderController {
  list(): Promise<ProviderInfo[]>;
  setApiKey(providerId: string, apiKey: string): Promise<ProviderInfo[]>;
  logout(providerId: string): Promise<ProviderInfo[]>;
  startOAuth(providerId: string): OAuthLoginState;
  getOAuthStatus(loginId: string): OAuthLoginState | null;
  submitOAuthInput(loginId: string, value: string): boolean;
  cancelOAuth(loginId: string): boolean;
  dispose(): void;
}

export function createProviderController(options: {
  modelRuntime: ModelRuntime;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}): ProviderController {
  const { modelRuntime } = options;
  const logins = new Map<string, ActiveLogin>();

  const cleanupLater = (loginId: string) => {
    const timer = setTimeout(() => {
      logins.delete(loginId);
    }, 60_000);
    timer.unref?.();
  };

  const list = async (): Promise<ProviderInfo[]> => {
    const creds = await modelRuntime.listCredentials();
    const credTypeByProvider = new Map(creds.map((c) => [c.providerId, c.type]));

    const providers = modelRuntime.getProviders().map((p) => {
      const auth = p.auth as { oauth?: unknown; apiKey?: unknown } | undefined;
      const featuredIdx = FEATURED_ORDER.indexOf(p.id);
      const configured = modelRuntime.hasConfiguredAuth(p.id);
      const authType = credTypeByProvider.get(p.id);
      return {
        providerId: p.id,
        name: p.name || p.id,
        supportsOAuth: Boolean(auth?.oauth),
        supportsApiKey: Boolean(auth?.apiKey),
        configured,
        authType: authType === "oauth" || authType === "api_key" ? authType : undefined,
        modelCount: modelRuntime.getModels(p.id).length,
        featured: featuredIdx !== -1,
      };
    });

    return providers.sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1;
      const ai = FEATURED_ORDER.indexOf(a.providerId);
      const bi = FEATURED_ORDER.indexOf(b.providerId);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
  };

  const setApiKey = async (providerId: string, apiKey: string): Promise<ProviderInfo[]> => {
    const provider = modelRuntime.getProvider(providerId);
    if (!provider) {
      throw new AppError("NOT_FOUND", `Unknown provider: ${providerId}`);
    }
    await modelRuntime.setRuntimeApiKey(providerId, apiKey.trim());
    await options.onProviderChanged?.(providerId);
    return list();
  };

  const logout = async (providerId: string): Promise<ProviderInfo[]> => {
    await modelRuntime.logout(providerId);
    await options.onProviderChanged?.(providerId);
    return list();
  };

  const cancelOAuth = (loginId: string): boolean => {
    const active = logins.get(loginId);
    if (active?.state.status !== "pending") return false;
    clearTimeout(active.timer);
    active.state.status = "cancelled";
    active.state.prompt = undefined;
    active.rejectPrompt?.(new Error("Login cancelled"));
    active.resolvePrompt = undefined;
    active.rejectPrompt = undefined;
    active.abortController.abort();
    cleanupLater(loginId);
    return true;
  };

  const startOAuth = (providerId: string): OAuthLoginState => {
    const provider = modelRuntime.getProvider(providerId);
    const auth = provider?.auth as { oauth?: unknown } | undefined;
    if (!provider || !auth?.oauth) {
      throw new AppError("BAD_REQUEST", `Provider does not support OAuth login: ${providerId}`);
    }

    const loginId = randomUUID();
    const abortController = new AbortController();
    const state: OAuthLoginState = {
      loginId,
      providerId,
      status: "pending",
      messages: [],
    };

    const timer = setTimeout(() => {
      cancelOAuth(loginId);
    }, LOGIN_TIMEOUT_MS);
    timer.unref?.();

    const active: ActiveLogin = { state, abortController, timer };
    logins.set(loginId, active);

    void modelRuntime
      .login(
        providerId,
        "oauth",
        {
          signal: abortController.signal,
          notify(event) {
            if (event.type === "auth_url") {
              state.authUrl = event.url;
              state.instructions = event.instructions;
            } else if (event.type === "device_code") {
              state.deviceCode = {
                userCode: event.userCode,
                verificationUri: event.verificationUri,
                verificationUriComplete: event.verificationUriComplete,
              };
            } else if (event.type === "progress" || event.type === "info") {
              state.messages = [...state.messages.slice(-19), event.message];
            }
          },
          prompt(prompt) {
            if (prompt.type === "select" && prompt.default) {
              return Promise.resolve(prompt.default);
            }

            const view: OAuthPromptView = {
              promptId: randomUUID(),
              type: prompt.type,
              message: prompt.message,
              placeholder: "placeholder" in prompt ? prompt.placeholder : undefined,
              options:
                prompt.type === "select"
                  ? prompt.options.map((o) => ({
                      id: o.id,
                      label: o.label,
                      description: o.description,
                    }))
                  : undefined,
            };
            state.prompt = view;

            return new Promise<string>((resolve, reject) => {
              const onAbort = () => {
                if (active.state.prompt?.promptId === view.promptId) {
                  active.state.prompt = undefined;
                }
                active.resolvePrompt = undefined;
                active.rejectPrompt = undefined;
                reject(new Error("Prompt cancelled"));
              };
              const combined = prompt.signal
                ? AbortSignal.any([abortController.signal, prompt.signal])
                : abortController.signal;
              if (combined.aborted) {
                onAbort();
                return;
              }
              combined.addEventListener("abort", onAbort, { once: true });

              active.resolvePrompt = (value) => {
                combined.removeEventListener("abort", onAbort);
                active.state.prompt = undefined;
                active.resolvePrompt = undefined;
                active.rejectPrompt = undefined;
                resolve(value);
              };
              active.rejectPrompt = (err) => {
                combined.removeEventListener("abort", onAbort);
                active.state.prompt = undefined;
                active.resolvePrompt = undefined;
                active.rejectPrompt = undefined;
                reject(err);
              };
            });
          },
        },
        { agentName: "coco" },
      )
      .then(async () => {
        clearTimeout(active.timer);
        if (state.status === "pending") {
          state.status = "completed";
          state.prompt = undefined;
          await options.onProviderChanged?.(providerId);
        }
        cleanupLater(loginId);
      })
      .catch((err: unknown) => {
        clearTimeout(active.timer);
        if (state.status === "pending") {
          state.status = "failed";
          state.prompt = undefined;
          state.error = toErrorMessage(err);
        }
        cleanupLater(loginId);
      });

    return { ...state };
  };

  return {
    list,
    setApiKey,
    logout,
    startOAuth,
    getOAuthStatus: (loginId) => {
      const entry = logins.get(loginId);
      return entry ? { ...entry.state, messages: [...entry.state.messages] } : null;
    },
    submitOAuthInput: (loginId, value) => {
      const active = logins.get(loginId);
      if (!active?.resolvePrompt) return false;
      active.resolvePrompt(value);
      return true;
    },
    cancelOAuth,
    dispose: () => {
      for (const loginId of [...logins.keys()]) {
        cancelOAuth(loginId);
      }
      logins.clear();
    },
  };
}
