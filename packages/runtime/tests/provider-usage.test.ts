import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProviderController } from "../src/providers.js";

const balance = {
  is_available: true,
  balance_infos: [
    {
      currency: "CNY",
      total_balance: "2.4100",
      granted_balance: "0.41",
      topped_up_balance: "2.00",
    },
  ],
};
const fetcher = vi.fn<typeof fetch>();
const saveKey = vi.fn(async () => {});
const model = { data: [{ id: "deepseek-flash" }, { id: "unknown" }] };
let rt: ModelRuntime;
let providers: ReturnType<typeof createProviderController>;
beforeEach(async () => {
  rt = await ModelRuntime.create({
    modelsPath: null,
    refreshOnCreate: false,
    credentials: {
      read: async () => undefined,
      list: async () => [],
      modify: async (_, fn) => fn(undefined),
      delete: async () => {},
    },
  });
  providers = createProviderController({ modelRuntime: rt, saveKey, fetch: fetcher });
});
afterEach(async () => {
  providers.dispose();
  await rt.dispose();
  vi.resetAllMocks();
});
it.each([
  ["openai", "sk-fake", "gpt-5.4", "https://api.openai.com/v1/models"],
  [
    "anthropic",
    "sk-ant-api03-fake",
    "claude-fable-5",
    "https://api.anthropic.com/v1/models?limit=1000",
  ],
  ["mistral", "fake", "codestral-2508", "https://api.mistral.ai/v1/models"],
])(
  "isolates %s API catalog, credential, refresh and logout from DeepSeek",
  async (id, key, modelId, url) => {
    const [first] = await providers.setApiKey("deepseek", "ds-fixture");
    fetcher.mockResolvedValueOnce(
      Response.json({ data: [{ id: modelId }, { id: "unsupported" }] }),
    );
    const rows = await providers.setApiKey(id, key, true);
    const connection = rows.find((p) => p.providerId === id);
    expect(connection).toMatchObject({ configured: true, billing: "usage", modelCount: 1 });
    expect(connection?.connectionId).not.toBe(first.connectionId);
    expect(connection?.balance).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const headers =
      id === "anthropic"
        ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
        : { Authorization: `Bearer ${key}` };
    expect(fetcher).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ redirect: "error", headers }),
    );
    expect((await rt.getAuth(id))?.auth.apiKey).toBe(key);
    fetcher.mockResolvedValueOnce(new Response("private", { status: 401 }));
    const refreshed = await providers.refresh(id);
    expect(refreshed.find((p) => p.providerId === id)?.unavailableReason).toMatch(/密钥无效/);
    expect((await providers.logout(id))[0].connectionId).toBe(first.connectionId);
    expect(providers.connectionId(id)).toBeUndefined();
  },
);
it("rejects subscription tokens before model discovery", async () => {
  await expect(providers.setApiKey("openai", "not-a-developer-key", true)).rejects.toThrow(/API/);
  await expect(providers.setApiKey("anthropic", "sk-ant-oat01-test", true)).rejects.toThrow(/API/);
  expect(fetcher).not.toHaveBeenCalled();
  expect(saveKey).not.toHaveBeenCalled();
});
it("keeps dedicated plan keys on subscription endpoints with no paid verification request", async () => {
  const rows = await providers.setApiKey("qwen-token-plan-individual-cn", "sk-sp-test", true);
  expect(rows.find((p) => p.configured)?.billing).toBe("subscription");
  const models = providers.listModels().filter((m) => m.configured);
  expect(models.length).toBeGreaterThan(0);
  expect(
    models.every(
      (m) => m.billing === "subscription" && m.provider === "qwen-token-plan-individual-cn",
    ),
  ).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
});
it("uses Pi OpenRouter PKCE on loopback and only persists the exchanged key", async () => {
  const opened = Promise.withResolvers<string>();
  const controller = createProviderController({
    modelRuntime: rt,
    saveKey,
    openAuthorizationUrl: opened.resolve,
  });
  const transport = vi.fn(async () => Response.json({ key: "sk-or-fake" }));
  vi.stubGlobal("fetch", transport);
  try {
    const pending = controller.loginOpenRouter("attempt");
    const url = new URL(await opened.promise);
    expect(url.origin).toBe("https://openrouter.ai");
    const callback = new URL(url.searchParams.get("callback_url") ?? "");
    expect(callback.hostname).toBe("127.0.0.1");
    callback.searchParams.set("code", "fixture");
    const { get } = await import("node:http");
    const done = new Promise<void>((resolve, reject) =>
      get(callback, (res) => {
        res.resume();
        res.on("end", resolve);
      }).on("error", reject),
    );
    const rows = await pending;
    await done;
    expect(transport).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/auth/keys",
      expect.objectContaining({ method: "POST" }),
    );
    expect(saveKey).toHaveBeenCalledWith("openrouter", "sk-or-fake", expect.any(String));
    expect(JSON.stringify(rows)).not.toContain("sk-or-fake");
    expect(rows.find((p) => p.configured)?.billing).toBe("usage");
  } finally {
    controller.dispose();
    vi.unstubAllGlobals();
  }
});
it("discards a late sign-in after cancellation", async () => {
  const controller = createProviderController({
    modelRuntime: rt,
    saveKey,
    openAuthorizationUrl: vi.fn(),
  });
  const oauth = rt.getProvider("openrouter")?.auth.oauth;
  if (!oauth) throw Error("missing OpenRouter");
  const done = Promise.withResolvers<Awaited<ReturnType<typeof oauth.login>>>();
  const stub = vi.spyOn(oauth, "login").mockReturnValue(done.promise);
  try {
    const pending = controller.loginOpenRouter("attempt");
    controller.cancelLogin("attempt");
    done.resolve({
      type: "oauth",
      access: "sk-fake",
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
    });
    await expect(pending).rejects.toThrow(/取消/);
    expect(saveKey).not.toHaveBeenCalled();
  } finally {
    stub.mockRestore();
    controller.dispose();
  }
});
describe("DeepSeek metadata (no inference)", () => {
  it("limits discovery to Pi models, preserves decimal amounts and does not expose credentials", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(Response.json(balance));
    const rows = await providers.setApiKey("deepseek", "test-secret", true);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.deepseek.com/models",
      "https://api.deepseek.com/user/balance",
    ]);
    expect(JSON.stringify(rows)).not.toContain("test-secret");
    expect(rows[0].balance?.amounts[0].total).toBe("2.4100");
    expect(
      providers
        .listModels()
        .filter((m) => m.configured)
        .map((m) => m.modelId),
    ).toEqual(["deepseek-flash"]);
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(new Response("", { status: 429 }));
    const [next] = await providers.refresh("deepseek");
    expect(next.balance?.amounts[0].total).toBe("2.4100");
    expect(next.balanceError).toMatch(/频繁/);
  });
  it("retains credentials when verification fails, without echoing the upstream error", async () => {
    const [before] = await providers.setApiKey("deepseek", "original");
    fetcher.mockResolvedValueOnce(new Response("secret", { status: 401 }));
    await expect(providers.setApiKey("deepseek", "new", true)).rejects.toThrow(/密钥无效/);
    expect((await providers.list())[0].connectionId).toBe(before.connectionId);
    expect(saveKey).toHaveBeenCalledTimes(1);
  });
  it("blocks known insufficient balance, not a missing balance", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(Response.json({ ...balance, is_available: false }));
    await providers.setApiKey("deepseek", "test", true);
    expect(providers.listModels()[0].unavailableReason).toMatch(/余额不足/);
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(Response.json(balance));
    await providers.refresh("deepseek");
    expect(providers.listModels()[0].unavailableReason).toBeUndefined();
  });
  it("never saves a replacement if the balance endpoint rejects its credentials", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(new Response("", { status: 401 }));
    await expect(providers.setApiKey("deepseek", "test", true)).rejects.toThrow(/密钥无效/);
    expect(saveKey).not.toHaveBeenCalled();
  });
  it("coalesces simultaneous refreshes for the same connection", async () => {
    await providers.setApiKey("deepseek", "test");
    fetcher
      .mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(Response.json(balance));
    await Promise.all([providers.refresh("deepseek"), providers.refresh("deepseek")]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("discards a late refresh after disconnect", async () => {
    await providers.setApiKey("deepseek", "original");
    const defer = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(defer.promise).mockResolvedValue(Response.json(balance));
    const refresh = providers.refresh("deepseek");
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
    await providers.logout("deepseek");
    defer.resolve(Response.json(model));
    await refresh;
    expect((await providers.list())[0]).toMatchObject({ configured: false });
    expect((await providers.list())[0].balance).toBeUndefined();
  });
});
