import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createProviderController } from "../src/providers.js";

describe("createProviderController", () => {
  it("exposes only approved API providers and keeps API keys in memory without writing to auth.json", async () => {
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
      expect(initial.map((p) => p.providerId).slice(0, 4)).toEqual([
        "deepseek",
        "openai",
        "anthropic",
        "mistral",
      ]);
      expect(initial.find((p) => p.providerId === "kimi-coding")).toMatchObject({
        billing: "subscription",
        subscriptionLogin: "Kimi Code (subscription)",
      });
      expect(initial.find((p) => p.providerId === "openai")?.subscriptionLogin).toMatch(/ChatGPT/);
      expect(initial.find((p) => p.providerId === "openrouter")?.browserLogin).toBe(true);
      expect(initial[0]?.providerId).toBe("deepseek");
      expect(initial[0]?.configured).toBe(false);
      expect(initial[0]?.modelCount).toBeGreaterThan(0);

      await expect(controller.setApiKey("openai-codex", "sk-nope")).rejects.toThrow(/deepseek/i);
      await expect(controller.logout("../anthropic")).rejects.toThrow(/deepseek/i);

      const secretKey = "sk-deepseek-fake-test-key";
      const updated = await controller.setApiKey("deepseek", secretKey);
      expect(onProviderChanged).toHaveBeenCalledWith("deepseek");
      expect(updated[0]?.configured).toBe(true);
      expect(JSON.stringify(updated)).not.toContain(secretKey);

      const stored = JSON.parse(readFileSync(authPath, "utf8")) as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual([]);

      const afterLogout = await controller.logout("deepseek");
      expect(afterLogout[0]?.configured).toBe(false);
    } finally {
      controller.dispose();
      await runtime.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
