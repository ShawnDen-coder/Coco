import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createCredentialStore } from "../main/credentials";
import { isOpenRouterAuthorization } from "../main/provider-authorization";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "test",
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (buffer: Buffer) => ({ result: buffer.toString() }),
  },
}));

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
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
