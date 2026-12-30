import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createCredentialStore } from "../main/credentials";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "test",
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (buffer: Buffer) => ({ result: buffer.toString() }),
  },
}));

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
