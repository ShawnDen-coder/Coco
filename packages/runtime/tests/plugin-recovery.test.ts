import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_PLUGIN_SCHEMA_URL } from "@coco/plugin-sdk";
import { expect, it } from "vitest";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";

it("retires only recovered startup errors after dev reload, reinstall and removal", async () => {
  const root = mkdtempSync(join(tmpdir(), "coco-recovery-"));
  const catalog = join(root, "catalog");
  const config = loadAndStripEnv(
    { DATA_DIR: join(root, "data"), COCO_PLUGIN_CATALOG_DIR: catalog },
    {},
  );
  const source = join(catalog, "plugin-demo");
  const other = join(root, "other");
  const write = (dir: string, name: string, broken: boolean) => {
    mkdirSync(dir, { recursive: true });
    const entry = broken ? "broken.mjs" : "server.mjs";
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({
        $schema: AGENT_PLUGIN_SCHEMA_URL,
        name,
        version: "0.1.0",
        extensions: { "com.coco.desktop": { capabilities: { server: `./${entry}` } } },
      }),
    );
    writeFileSync(
      join(dir, entry),
      broken
        ? `throw new Error("broken ${name}");`
        : `export default {name:${JSON.stringify(name)},version:"0.1.0",declare(){}}`,
    );
  };
  write(source, "demo", true);
  write(other, "other", true);
  let runtime = await createCocoRuntime(config);
  try {
    runtime.services.pluginManager.installFromDir(source);
    runtime.services.pluginManager.installFromDir(other);
    await runtime.stop();
    runtime = await createCocoRuntime(config);
    const { pluginManager, pluginIssues, pluginHost } = runtime.services;
    const warnings = (name: string) => pluginIssues.filter((issue) => issue.name === name);
    expect(warnings("demo")).toHaveLength(1);
    expect(warnings("other")).toHaveLength(1);
    write(source, "demo", false);
    writeFileSync(join(source, "hooks.json"), "invalid");
    const stop = await pluginManager.watchDevelopmentPlugins(() => {});
    try {
      expect(pluginHost.isLoaded("demo")).toBe(true);
      expect(warnings("demo").map((issue) => issue.message)).toEqual([
        expect.stringContaining("Portable Hooks"),
      ]);
      expect(warnings("other")).toHaveLength(1);
      const failed = await pluginManager.hotInstallFromDir(other);
      expect(failed.hotLoaded).toBe(false);
      expect(warnings("other")).toHaveLength(1);
      write(other, "other", false);
      const installed = await pluginManager.hotInstallFromDir(other);
      expect(installed.hotLoaded, installed.hotLoadError).toBe(true);
      expect(warnings("other")).toEqual([]);
      expect(warnings("demo")).toHaveLength(1);
      pluginManager.remove("demo");
      expect(pluginIssues).toEqual([]);
    } finally {
      await stop();
    }
  } finally {
    await runtime.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
