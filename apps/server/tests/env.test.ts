import { describe, expect, it } from "vitest";
import { loadAndStripEnv } from "../src/config.js";

describe("loadAndStripEnv", () => {
  it("reads validated config and strips secrets from process.env", () => {
    const processEnv: NodeJS.ProcessEnv = {
      COCO_ACCESS_TOKEN: "top-secret",
      ANTHROPIC_API_KEY: "sk-ant-123",
      GEMINI_API_KEY: "gem-456",
      PATH: "/usr/bin",
    };

    const config = loadAndStripEnv(
      {
        COCO_ACCESS_TOKEN: "top-secret",
        ANTHROPIC_API_KEY: "sk-ant-123",
        GEMINI_API_KEY: "gem-456",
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
    expect(config.providerApiKeys.get("anthropic")).toBe("sk-ant-123");
    expect(config.providerApiKeys.get("google")).toBe("gem-456");

    expect(processEnv.COCO_ACCESS_TOKEN).toBeUndefined();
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
