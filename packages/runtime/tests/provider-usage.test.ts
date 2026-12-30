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
    expect(providers.listModels().map((m) => m.modelId)).toEqual(["deepseek-flash"]);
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
