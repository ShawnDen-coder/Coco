import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createCredentialStore, transformPluginCredential } from "../main/credentials";
import { isChatGPTAuthorization, isOpenRouterAuthorization } from "../main/provider-authorization";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "test",
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (buffer: Buffer) => ({ result: buffer.toString() }),
  },
}));

it("does not open encrypted model credentials through the plugin channel", async () => {
  const encoded = await transformPluginCredential("seal", "sample");
  expect(await transformPluginCredential("open", encoded)).toBe("sample");
  await expect(
    transformPluginCredential(
      "open",
      Buffer.from('{"providerId":"deepseek","key":"fixture"}').toString("base64"),
    ),
  ).rejects.toThrow("连接数据无效");
});

it("accepts only the exact ChatGPT grant, including on reauthorization", () => {
  const url = new URL("https://auth.openai.com/api/accounts/authorize");
  url.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    agent_name_hint: "Coco",
    ext_agent_host_id: `urn:uuid:${crypto.randomUUID()}`,
    response_type: "code",
    redirect_uri: "http://127.0.0.1:4000/auth/callback",
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    resource: "https://api.openai.com/v1",
    state: "a".repeat(43),
    nonce: "b".repeat(43),
    code_challenge: "c".repeat(43),
    code_challenge_method: "S256",
  }).toString();
  expect(isChatGPTAuthorization(url.href)).toBe(true);
  url.searchParams.set("client_id", "oaiapp_demo");
  expect(isChatGPTAuthorization(url.href)).toBe(false);
  url.searchParams.delete("agent_name_hint");
  expect(isChatGPTAuthorization(url.href)).toBe(true);
  for (const bad of [
    url.href.replace("127.0.0.1", "example.com"),
    url.href.replace("auth.openai.com", "example.com"),
    `${url.href}&token=test`,
    url.href.replace("S256", "plain"),
  ])
    expect(isChatGPTAuthorization(bad)).toBe(false);
});
it("accepts only Pi OpenRouter authorization with a private loopback callback", () => {
  const url = new URL("https://openrouter.ai/auth");
  url.searchParams.set(
    "callback_url",
    `http://127.0.0.1:4123/oauth/callback/${crypto.randomUUID()}`,
  );
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", "a".repeat(43));
  expect(isOpenRouterAuthorization(url.href)).toBe(true);
  expect(
    isOpenRouterAuthorization(url.href.replace("openrouter.ai", "openrouter.ai.example.com")),
  ).toBe(false);
  expect(isOpenRouterAuthorization(url.href.replace("127.0.0.1", "example.com"))).toBe(false);
  expect(isOpenRouterAuthorization(url.href.replace("S256", "plain"))).toBe(false);
});
it("restores independent connections, rejects swapped files and preserves legacy DeepSeek keys", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coco-api-keys-"));
  const path = (name: string) => join(dir, "secrets", `${name}.enc`);
  try {
    const store = createCredentialStore(dir);
    await Promise.all([
      store.save("deepseek", "ds", "one"),
      store.save("openai", "sk-fixture", "two"),
    ]);
    const restarted = createCredentialStore(dir);
    expect(await restarted.load()).toEqual([
      { providerId: "deepseek", key: "ds", connectionId: "one" },
      { providerId: "openai", key: "sk-fixture", connectionId: "two" },
    ]);
    await expect(restarted.save("../openai", null, "two")).rejects.toThrow();
    await writeFile(path("anthropic"), await readFile(path("openai")));
    await expect(restarted.load()).rejects.toThrow(/无法识别/);
    await restarted.save("anthropic", null, "unused");
    await restarted.save("openai", null, "two");
    expect(await restarted.load()).toEqual([
      { providerId: "deepseek", key: "ds", connectionId: "one" },
    ]);
    await writeFile(path("deepseek"), "old");
    expect(await restarted.load()).toEqual([
      { providerId: "deepseek", key: "old", connectionId: "legacy-deepseek" },
    ]);
    await writeFile(path("deepseek"), JSON.stringify({ key: "old", connectionId: "prior" }));
    expect(await restarted.load()).toEqual([
      { providerId: "deepseek", key: "old", connectionId: "prior" },
    ]);
    const gwId = "gw-11111111-1111-4111-8111-111111111111";
    const gwPayload = JSON.stringify({
      providerId: gwId,
      presetId: "magpie",
      name: "Magpie Local",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
      connectionId: "conn-1",
    });
    await restarted.save(gwId, gwPayload, "conn-1");
    await expect(restarted.save("gw-not-a-uuid", gwPayload, "conn-1")).rejects.toThrow();
    expect(await restarted.load()).toContainEqual({
      providerId: gwId,
      key: gwPayload,
      connectionId: "conn-1",
    });
    await restarted.save(gwId, null, "conn-1");
    expect((await restarted.load()).find((e) => e.providerId === gwId)).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
