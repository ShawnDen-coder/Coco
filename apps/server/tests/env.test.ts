import { describe, expect, it } from "vitest";
import { loadAndStripEnv } from "../src/config.js";

describe("loadAndStripEnv", () => {
  it("loads only DEEPSEEK_API_KEY and strips all sensitive env vars from process.env", () => {
    const processEnv: NodeJS.ProcessEnv = {
      COCO_ACCESS_TOKEN: "top-secret",
      DEEPSEEK_API_KEY: "ds-123",
      ANTHROPIC_API_KEY: "sk-ant-123",
      GEMINI_API_KEY: "gem-456",
      PATH: "/usr/bin",
    };

    const config = loadAndStripEnv(
      {
        COCO_ACCESS_TOKEN: "top-secret",
        DEEPSEEK_API_KEY: "ds-123",
        PORT: 4321,
        DATA_DIR: "./.data",
        WEB_DIST_DIR: "../web/dist",
        APPROVAL_TIMEOUT_MS: 600_000,
        SHUTDOWN_TIMEOUT_MS: 15_000,
      },
      processEnv,
    );

    expect(config.accessToken).toBe("top-secret");
    expect(config.port).toBe(4321);
    expect([...config.providerApiKeys.entries()]).toEqual([["deepseek", "ds-123"]]);

    expect(processEnv.COCO_ACCESS_TOKEN).toBeUndefined();
    expect(processEnv.DEEPSEEK_API_KEY).toBeUndefined();
    expect(processEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(processEnv.GEMINI_API_KEY).toBeUndefined();
    expect(processEnv.PATH).toBe("/usr/bin");
  });

  it("throws when COCO_ACCESS_TOKEN is missing in production", () => {
    expect(() => loadAndStripEnv({ NODE_ENV: "production" }, {})).toThrow("COCO_ACCESS_TOKEN");
  });

  it("allows omitting COCO_ACCESS_TOKEN in development mode", () => {
    const config = loadAndStripEnv({ NODE_ENV: "development" }, {});
    expect(config.accessToken).toBeNull();
    expect(config.nodeEnv).toBe("development");
  });
});
