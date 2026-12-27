import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createProviderController } from "../src/providers.js";

describe("createProviderController", () => {
  it("lists openai-codex and google-ai-ultra and supports in-memory API key without writing key to auth.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-providers-"));
    const authPath = join(dir, "auth.json");
    const runtime = await ModelRuntime.create({
      authPath,
      modelsPath: null,
      refreshOnCreate: false,
    });
    const onProviderChanged = vi.fn();
    const controller = createProviderController({
      modelRuntime: runtime,
      onProviderChanged,
    });

    try {
      const initial = await controller.list();
      const codex = initial.find((p) => p.providerId === "openai-codex");
      const geminiUltra = initial.find((p) => p.providerId === "google-ai-ultra");
      expect(codex?.supportsOAuth).toBe(true);
      expect(codex?.featured).toBe(true);
      expect(geminiUltra?.supportsOAuth).toBe(true);
      expect(geminiUltra?.featured).toBe(true);

      const secretKey = "AIza-fake-test-key-never-leak";
      const updated = await controller.setApiKey("google", secretKey);
      expect(onProviderChanged).toHaveBeenCalledWith("google");
      const google = updated.find((p) => p.providerId === "google");
      expect(google?.configured).toBe(true);
      expect(google?.authType).toBe("api_key");
      expect(JSON.stringify(updated)).not.toContain(secretKey);

      const stored = JSON.parse(readFileSync(authPath, "utf8")) as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual([]);

      const afterLogout = await controller.logout("google");
      expect(afterLogout.find((p) => p.providerId === "google")?.configured).toBe(false);
    } finally {
      controller.dispose();
      await runtime.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles interactive OAuth notify/prompt/submit lifecycle via ModelRuntime.login", async () => {
    const onProviderChanged = vi.fn();
    const fakeRuntime = {
      listCredentials: async () => [],
      getProviders: () => [{ id: "openai-codex", name: "OpenAI Codex", auth: { oauth: {} } }],
      hasConfiguredAuth: () => false,
      getModels: () => [],
      getProvider: (id: string) =>
        id === "openai-codex"
          ? { id: "openai-codex", name: "OpenAI Codex", auth: { oauth: {} } }
          : undefined,
      login: async (
        _id: string,
        _type: string,
        interaction: {
          notify: (e: unknown) => void;
          prompt: (p: unknown) => Promise<string>;
        },
      ) => {
        interaction.notify({
          type: "auth_url",
          url: "https://auth.example.test/authorize",
          instructions: "Sign in and paste redirect URL",
        });
        const code = await interaction.prompt({
          type: "manual_code",
          message: "Paste redirect URL",
        });
        if (code !== "http://localhost:1455/auth/callback?code=abc") {
          throw new Error("Unexpected code");
        }
        return { type: "oauth", access: "a", refresh: "r", expires: Date.now() + 3600_000 };
      },
      logout: async () => {},
      setRuntimeApiKey: async () => {},
    } as unknown as ModelRuntime;

    const controller = createProviderController({
      modelRuntime: fakeRuntime,
      onProviderChanged,
    });

    try {
      const started = controller.startOAuth("openai-codex");
      await new Promise((r) => setTimeout(r, 20));

      const waiting = controller.getOAuthStatus(started.loginId);
      expect(waiting?.status).toBe("pending");
      expect(waiting?.authUrl).toBe("https://auth.example.test/authorize");
      expect(waiting?.prompt?.type).toBe("manual_code");

      expect(
        controller.submitOAuthInput(
          started.loginId,
          "http://localhost:1455/auth/callback?code=abc",
        ),
      ).toBe(true);
      await new Promise((r) => setTimeout(r, 20));

      const done = controller.getOAuthStatus(started.loginId);
      expect(done?.status).toBe("completed");
      expect(onProviderChanged).toHaveBeenCalledWith("openai-codex");
    } finally {
      controller.dispose();
    }
  });
});
