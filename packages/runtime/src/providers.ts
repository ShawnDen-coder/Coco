import { randomUUID } from "node:crypto";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ChatGPTAccess } from "./chatgpt.js";
import { type ApiProviderId, apiProviderIds, isApiProvider, usesPlanKey } from "./config.js";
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
  chatgpt?: ChatGPTAccess;
  openAuthorizationUrl?: (url: string) => void;
  initialConnectionIds?: ReadonlyMap<string, string>;
  isInUse?: (id: string) => boolean;
  onProviderChanged?: (providerId: string) => Promise<void> | void;
}) {
  const { modelRuntime, chatgpt } = options;
  let revokeWarning: string | undefined;
  let disposed = false;
  let login: { provider: string; id: string; controller: AbortController } | undefined;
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
  if (chatgpt?.active) {
    if (connections.has("openai")) throw new Error("OpenAI 连接冲突，停止加载。");
    connections.set("openai", chatgpt.active.connectionId);
  }
  function isChatGPT(id: string) {
    return id === "openai" && !!chatgpt?.active;
  }
  function billing(id: ApiProviderId): "usage" | "subscription" {
    return usesPlanKey(id) || isChatGPT(id) ? "subscription" : "usage";
  }
  function connectionId(id: string) {
    return !changing.has(id) && (isChatGPT(id) || modelRuntime.hasConfiguredAuth(id))
      ? connections.get(id)
      : undefined;
  }
  function listModels(): ModelInfo[] {
    return apiProviderIds.flatMap((id) => {
      const current = connectionId(id);
      if (!current) return [];
      const snapshot = current ? snapshots.get(current) : undefined;
      const names = isChatGPT(id)
        ? new Map(chatgpt?.active?.models.map((m) => [m.id, m.name]))
        : undefined;
      const models = names
        ? Array.from(names.keys()).flatMap((slug) => {
            const model = modelRuntime.getModel(id, slug);
            return model?.api === "openai-responses" &&
              model.baseUrl === "https://api.openai.com/v1"
              ? [model]
              : [];
          })
        : modelRuntime.getModels(id);
      return models
        .filter((model) => !snapshot?.modelIds || snapshot.modelIds.has(model.id))
        .map((model) => ({
          unavailableReason: snapshot?.unavailableReason,
          provider: id,
          providerName: isChatGPT(id) ? "ChatGPT" : (modelRuntime.getProvider(id)?.name ?? id),
          modelId: model.id,
          label: names?.get(model.id) ?? (model.name || model.id),
          billing: billing(id),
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
      const pi = modelRuntime.getProvider(id);
      const modelCount = current
        ? models.filter((m) => m.provider === id).length
        : modelRuntime.getModels(id).length;
      return {
        providerId: id,
        subscriptionLogin: pi?.auth.oauth?.isSubscription ? pi.auth.oauth.name : undefined,
        browserLogin: (id === "openrouter" || (id === "openai" && !!chatgpt)) && !!pi?.auth.oauth,
        accounts: id === "openai" ? chatgpt?.accounts : undefined,
        accountId: id === "openai" ? chatgpt?.active?.accountId : undefined,
        notice: id === "openai" ? revokeWarning : undefined,
        balance: snapshot?.balance,
        balanceError: snapshot?.balanceError,
        modelError:
          snapshot?.modelError ??
          (isChatGPT(id) && !modelCount ? "当前账号没有与 Pi 兼容的 ChatGPT 模型。" : undefined),
        unavailableReason: snapshot?.unavailableReason,
        name: pi?.name || id,
        billing: billing(id),
        connectionId: current,
        configured: !!current,
        modelCount,
      };
    });
  }
  async function refresh(id: string) {
    const current = connectionId(id);
    if (!current || !isApiProvider(id)) throw new AppError("BAD_REQUEST", "请先连接提供方。");
    if (usesPlanKey(id)) throw new AppError("BAD_REQUEST", "套餐模型由 Pi 提供，不支持在线刷新。");
    let job = refreshes.get(current);
    if (!job) {
      job = (async () => {
        if (isChatGPT(id) && chatgpt) {
          const prior = snapshots.get(current);
          try {
            const auth = await modelRuntime.getAuth(id);
            if (
              !auth?.auth.apiKey ||
              !modelRuntime.isUsingSubscription(id) ||
              current !== connectionId(id)
            )
              throw new Error();
            await chatgpt.refreshCatalog(current, auth.auth.apiKey);
            if (current === connectionId(id) && snapshots.get(current) === prior)
              snapshots.delete(current);
          } catch (err) {
            if (current === connectionId(id) && snapshots.get(current) === prior) {
              const message =
                err instanceof AppError ? err.message : "无法刷新 ChatGPT 模型，请检查授权。";
              snapshots.set(current, {
                ...prior,
                modelError: message,
                unavailableReason:
                  err instanceof AppError && err.code === "UNAUTHORIZED"
                    ? message
                    : prior?.unavailableReason,
              });
            }
          }
          return;
        }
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
    if (key && isChatGPT(id))
      throw new AppError("CONFLICT", "请先断开 ChatGPT 套餐，再使用 API 密钥。");
    if (login?.provider === id) {
      login.controller.abort();
      login = undefined;
    }
    if (changing.has(id) || options.isInUse?.(id))
      throw new AppError("CONFLICT", "连接正在使用，请先结束运行并处理队列。");
    changing.add(id);
    try {
      if (key === null && isChatGPT(id) && chatgpt) {
        const revoked = await chatgpt.logout();
        revokeWarning = revoked
          ? undefined
          : "已在本机退出，未能确认远程撤销。请在 ChatGPT 设置中断开 Coco。";
        const old = connections.get(id);
        if (old) snapshots.delete(old);
        connections.delete(id);
        await modelRuntime.logout(id);
      } else {
        const snapshot =
          verify && key && !usesPlanKey(id)
            ? await readProviderMetadata(id, key, fetcher)
            : undefined;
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
      }
    } finally {
      changing.delete(id);
    }
    await options.onProviderChanged?.(id);
    return list();
  }
  async function loginChatGPT(attemptId: string, accountId?: string) {
    const open = options.openAuthorizationUrl;
    if (
      !open ||
      !chatgpt ||
      disposed ||
      !modelRuntime.getProvider("openai")?.auth.oauth?.isSubscription
    )
      throw new AppError("BAD_REQUEST", "当前无法登录 ChatGPT。");
    if (login || connections.has("openai") || changing.has("openai") || options.isInUse?.("openai"))
      throw new AppError("CONFLICT", "请先断开已有的 OpenAI 连接。");
    const controller = new AbortController();
    login = { provider: "openai", id: attemptId, controller };
    changing.add("openai");
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
      const id = await chatgpt.login(accountId, open, signal);
      connections.set("openai", id);
      revokeWarning = undefined;
      await modelRuntime.refresh({ providers: ["openai"], allowNetwork: false });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        "BAD_REQUEST",
        controller.signal.aborted ? "授权已取消。" : "ChatGPT 登录未完成，请检查授权后重试。",
      );
    } finally {
      changing.delete("openai");
      if (login?.controller === controller) login = undefined;
    }
    await options.onProviderChanged?.("openai");
    return list();
  }
  async function loginOpenRouter(attemptId: string) {
    const oauth = modelRuntime.getProvider("openrouter")?.auth.oauth;
    const open = options.openAuthorizationUrl;
    if (!oauth || !open || disposed) throw new AppError("BAD_REQUEST", "当前无法打开授权页面。");
    if (login || changing.has("openrouter") || connections.has("openrouter"))
      throw new AppError("CONFLICT", "已有连接或授权正在进行。");
    const controller = new AbortController();
    login = { provider: "openrouter", id: attemptId, controller };
    try {
      // Use Pi's public provider flow directly: runtime.login would persist to auth.json.
      // OpenRouter issues a permanent user-controlled API key, not a refreshable token.
      const credential = await oauth.login({
        signal: controller.signal,
        notify(event) {
          if (event.type === "auth_url" && !controller.signal.aborted) open(event.url);
        },
        prompt(prompt) {
          const signal = prompt.signal ?? controller.signal;
          return new Promise<string>((_, reject) => {
            if (signal.aborted) reject(new Error("Cancelled"));
            else
              signal.addEventListener("abort", () => reject(new Error("Cancelled")), {
                once: true,
              });
          });
        },
      });
      if (controller.signal.aborted || disposed || login?.controller !== controller)
        throw new Error();
      if (!credential.access || credential.refresh) throw new Error();
      login = undefined;
      return await changeKey("openrouter", credential.access);
    } catch {
      throw new AppError(
        "BAD_REQUEST",
        controller.signal.aborted ? "授权已取消。" : "授权未完成，请重试。",
      );
    } finally {
      if (login?.controller === controller) login = undefined;
    }
  }
  return {
    list,
    listModels,
    loginOpenRouter,
    loginChatGPT,
    resolveModel(id: string, modelId: string): ReturnType<ModelRuntime["getModel"]> {
      const model = modelRuntime.getModel(id, modelId);
      if (!model || !isChatGPT(id)) return model;
      return {
        ...model,
        compat: {
          ...model.compat,
          supportsAdditionalTools: true,
          supportsMidConvoSystemMessages: true,
          supportsToolSearch: false,
        },
      };
    },
    cancelLogin(attemptId: string) {
      if (login?.id === attemptId) login.controller.abort();
    },
    catalog: () =>
      modelRuntime.getProviders().map(({ id, name, auth }) => ({
        id,
        name,
        apiKey: !!auth.apiKey?.login,
        oauth: auth.oauth?.name,
        subscription: !!auth.oauth?.isSubscription,
      })),
    recordFailure(selection: ActiveModel | null, status?: number, providerMessage?: string) {
      const fallback = "模型请求失败。请检查连接和模型权限后重试。";
      if (!selection?.connectionId || !isApiProvider(selection.provider)) return fallback;
      // Pi can report a terminal response.failed inside a successful HTTP stream.
      // Only classify known codes; never forward upstream messages to the desktop.
      const subscription = isChatGPT(selection.provider);
      const limit = subscription
        ? providerMessage?.match(
            /\bsubscription_sharing_(?:workplace_individual_)?usage_limit_exceeded\b/,
          )?.[0]
        : undefined;
      const issue = limit
        ? new AppError(
            "CONFLICT",
            limit.includes("workplace")
              ? "ChatGPT 工作区的个人额度已用完，请联系管理员。"
              : "ChatGPT 套餐额度已用完，请查看 ChatGPT 用量设置。",
          )
        : subscription && (status === 401 || status === 403)
          ? new AppError("UNAUTHORIZED", "ChatGPT 授权已失效或工作区无权限，请重新登录。")
          : status
            ? providerError(selection.provider, status)
            : undefined;
      if (!issue) return fallback;
      const id = selection.connectionId;
      if ((limit || status !== 429) && connectionId(selection.provider) === id) {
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
      login?.controller.abort();
      connections.clear();
      snapshots.clear();
      return chatgpt?.flush();
    },
  };
}
