import { randomUUID } from "node:crypto";
import type { CredentialStore } from "@earendil-works/pi-ai";
import { z } from "zod";
import { authorizeChatGPT, chatGPTModels, planScope, revokeChatGPT } from "./chatgpt-auth.js";
import { AppError } from "./errors.js";

const registration = z.object({
  id: z.uuid(),
  subject: z.string().min(1),
  clientId: z.string().min(1),
  label: z.string(),
});
const credential = z.object({
  type: z.literal("oauth"),
  access: z
    .string()
    .min(1)
    .refine((value) => !value.startsWith("sk-")),
  refresh: z.string().min(1),
  clientId: z.string().min(1),
  expires: z.number(),
  scopes: z.array(z.string()).refine((values) => values.includes(planScope)),
});
const stored = z.object({
  hostId: z.string().startsWith("urn:uuid:"),
  accounts: z.array(registration),
  active: z
    .object({
      connectionId: z.uuid(),
      accountId: z.uuid(),
      credential,
      models: z.array(z.object({ id: z.string(), name: z.string() })),
    })
    .optional(),
});
type State = z.infer<typeof stored>;
export type ChatGPTAccess = ReturnType<typeof createChatGPTAccess>;

// A profile has one active OpenAI billing identity. Signed-out registrations contain no tokens.
export function createChatGPTAccess(
  serialized: string | undefined,
  save: (data: string) => Promise<void>,
  fetcher: typeof fetch = globalThis.fetch,
) {
  let hasProfile = !!serialized;
  let state: State;
  try {
    state = serialized
      ? stored.parse(JSON.parse(serialized))
      : { hostId: `urn:uuid:${randomUUID()}`, accounts: [] };
    if (
      state.active &&
      !state.accounts.some(
        (account) =>
          account.id === state.active?.accountId &&
          account.clientId === state.active.credential.clientId,
      )
    )
      throw new Error();
  } catch {
    throw new Error("无法读取 ChatGPT 连接。");
  }
  let tail = Promise.resolve();
  let disposed = false;
  const catalogAborts = new Set<AbortController>();
  function serialize<T>(fn: () => Promise<T>) {
    const job = tail.then(fn);
    tail = job.then(
      () => {},
      () => {},
    );
    return job;
  }
  async function persist(next: State) {
    await save(JSON.stringify(next));
    state = next;
  }
  // Pi owns token resolution and refresh. A refresh must finish its encrypted write before logout.
  const credentials: CredentialStore = {
    read: async (id) => (id === "openai" ? state.active?.credential : undefined),
    list: async () => (state.active ? [{ providerId: "openai", type: "oauth" }] : []),
    modify: (id, change, options) =>
      serialize(async () => {
        options?.signal?.throwIfAborted();
        if (id !== "openai") throw new Error("不支持该登录方式。");
        const current = state.active;
        const next = await change(current?.credential);
        if (next === undefined) return current?.credential;
        const parsed = credential.safeParse(next);
        if (!current || !parsed.success || parsed.data.clientId !== current.credential.clientId)
          throw new Error("ChatGPT 授权已变更。");
        await persist({ ...state, active: { ...current, credential: parsed.data } });
        return parsed.data;
      }),
    delete: async (id) => {
      if (id === "openai" && state.active) await logout();
    },
  };
  async function login(
    accountId: string | undefined,
    open: (url: string) => void,
    signal: AbortSignal,
  ) {
    const account = state.accounts.find((a) => a.id === accountId);
    if (state.active || (accountId && !account))
      throw new AppError("CONFLICT", "请先检查当前 ChatGPT 账号。");
    if (!hasProfile) {
      await serialize(() => persist(state));
      hasProfile = true;
    }
    const result = await authorizeChatGPT(state.hostId, account, open, signal, fetcher);
    signal.throwIfAborted();
    const models = await chatGPTModels(result.credential.access, fetcher, signal);
    return serialize(async () => {
      signal.throwIfAborted();
      if (
        state.active ||
        (!account && state.accounts.some((a) => a.clientId === result.credential.clientId))
      )
        throw new AppError("CONFLICT", "请选择已有的 ChatGPT 账号重新登录。");
      const registered = account ?? {
        id: randomUUID(),
        clientId: result.credential.clientId,
        subject: result.subject,
        label: `ChatGPT · 账号 ${state.accounts.length + 1}`,
      };
      const active = {
        accountId: registered.id,
        connectionId: randomUUID(),
        credential: result.credential,
        models,
      };
      const accounts = account ? state.accounts : [...state.accounts, registered];
      await persist({ ...state, accounts, active });
      if (signal.aborted) {
        // Cancellation can race the main process's atomic encrypted write.
        await persist({ ...state, active: undefined });
        await revokeChatGPT(active.credential.clientId, active.credential.refresh, fetcher);
        signal.throwIfAborted();
      }
      return active.connectionId;
    });
  }
  function logout() {
    return serialize(async () => {
      const token = state.active?.credential;
      if (!token) return true;
      const revoked = await revokeChatGPT(token.clientId, token.refresh, fetcher);
      await persist({ ...state, active: undefined });
      return revoked;
    });
  }
  return {
    credentials,
    login,
    logout,
    get accounts() {
      return state.accounts.map(({ id, label }) => ({ id, label }));
    },
    get active() {
      const a = state.active;
      return a && { accountId: a.accountId, connectionId: a.connectionId, models: a.models };
    },
    async refreshCatalog(connectionId: string, access: string) {
      if (disposed) return;
      const controller = new AbortController();
      catalogAborts.add(controller);
      try {
        const models = await chatGPTModels(access, fetcher, controller.signal);
        if (disposed || controller.signal.aborted) return;
        await serialize(async () => {
          if (!disposed && state.active?.connectionId === connectionId)
            await persist({ ...state, active: { ...state.active, models } });
        });
      } finally {
        catalogAborts.delete(controller);
      }
    },
    flush: () => {
      disposed = true;
      for (const controller of catalogAborts) controller.abort();
      return tail;
    },
  };
}
