import { describe, expect, it } from "vitest";
import { loadAndStripEnv } from "../src/config.js";

describe("loadAndStripEnv", () => {
  it("leaves plugin trust to the distribution, including explicit empty overrides", () => {
    for (const source of [{}, { COCO_PLUGIN_ALLOWED_COMMANDS: "", COCO_PLUGIN_ALLOWED_URLS: "" }]) {
      expect(loadAndStripEnv({ DATA_DIR: ".", ...source }, {})).toMatchObject({
        pluginAllowedCommands: [],
        pluginAllowedUrls: [],
      });
    }
    expect(
      loadAndStripEnv({ DATA_DIR: ".", COCO_PLUGIN_ALLOWED_COMMANDS: "foo, bar" }, {})
        .pluginAllowedCommands,
    ).toEqual(["foo", "bar"]);
  });
  it("loads only DEEPSEEK_API_KEY and strips all sensitive env vars from process.env", () => {
    const processEnv: NodeJS.ProcessEnv = {
      COCO_ACCESS_TOKEN: "top-secret",
      COCO_EVAL_API_KEY: "evaluation-only",
      DEEPSEEK_API_KEY: "ds-123",
      ANTHROPIC_API_KEY: "sk-ant-123",
      GEMINI_API_KEY: "gem-456",
      PATH: "/usr/bin",
      PI_CODING_AGENT_DIR: "/unrelated/pi",
      PI_PACKAGE_DIR: "/unrelated/cli",
    };

    const config = loadAndStripEnv(
      {
        DEEPSEEK_API_KEY: "ds-123",
        DATA_DIR: "./.data",
        APPROVAL_TIMEOUT_MS: 600_000,
      },
      processEnv,
    );

    expect([...config.providerApiKeys.entries()]).toEqual([["deepseek", "ds-123"]]);

    expect(processEnv.COCO_ACCESS_TOKEN).toBeUndefined();
    expect(processEnv.COCO_EVAL_API_KEY).toBeUndefined();
    expect(processEnv.DEEPSEEK_API_KEY).toBeUndefined();
    expect(processEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(processEnv.GEMINI_API_KEY).toBeUndefined();
    expect(processEnv.PATH).toBe("/usr/bin");
    expect(processEnv.PI_CODING_AGENT_DIR).toBeUndefined();
    expect(processEnv.PI_PACKAGE_DIR).toBeUndefined();
  });
});
