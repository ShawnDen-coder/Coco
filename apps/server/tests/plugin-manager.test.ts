import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOperationRegistry } from "../src/domain/operations.js";
import { discoverAndActivatePlugins } from "../src/domain/plugin-discovery.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { createPluginManager } from "../src/domain/plugin-manager.js";

function writeSamplePlugin(dir: string) {
  mkdirSync(join(dir, "skills", "demo"), { recursive: true });
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "acme.demo",
      version: "0.1.0",
      title: "Demo",
      description: "Demo plugin",
      capabilities: {
        server: "./server.js",
        web: "./web.js",
        skills: "./skills",
      },
    }),
  );
  writeFileSync(
    join(dir, "server.js"),
    `export const serverFacet = {
  name: "acme.demo",
  version: "0.1.0",
  declare(builder) {
    builder.operation({
      operationId: "acme.demo.ping",
      description: "ping",
      system: "acme.demo",
      declaredRiskLevel: "R0",
      hasWrites: false,
      inputSchema: { safeParse: (v) => ({ success: true, data: v }) },
      preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
      execute: async () => ({ outcome: "applied", data: { ok: true } }),
    });
  },
};\n`,
  );
  writeFileSync(
    join(dir, "web.js"),
    "export default { name: 'acme.demo', version: '0.1.0', declare() {} };\n",
  );
  writeFileSync(join(dir, "skills", "demo", "SKILL.md"), "# Demo skill\n");
}

describe("PluginManager & skillPaths discovery", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("installs, verifies web assets, discovers skills, toggles enabled, and removes cleanly", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-plugin-mgr-"));
    tempDirs.push(root);
    const dataDir = join(root, "data");
    const catalogDir = join(root, "packages");
    const sourceDir = join(catalogDir, "plugin-demo");
    writeSamplePlugin(sourceDir);

    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const manager = createPluginManager({ dataDir, host, catalogDirs: [catalogDir] });

    // Catalog plugin is discoverable before installation.
    expect(manager.listAvailable()).toEqual([
      expect.objectContaining({
        name: "acme.demo",
        version: "0.1.0",
        title: "Demo",
        sourceDir,
        installed: false,
        enabled: false,
        activated: false,
      }),
    ]);

    const installed = manager.installFromDir(sourceDir);
    expect(installed.requiresRestart).toBe(true);
    expect(installed.entry.name).toBe("acme.demo");
    expect(manager.isRestartRequired()).toBe(true);
    expect(manager.listAvailable()[0]?.installed).toBe(true);
    expect(manager.listAvailable()[0]?.enabled).toBe(true);

    // Web list and asset resolution work strictly for enabled, verified plugins.
    const webPlugins = manager.listWebPlugins();
    expect(webPlugins).toEqual([
      {
        name: "acme.demo",
        version: "0.1.0",
        title: "Demo",
        entryUrl: "/api/plugins/acme.demo/web.js",
      },
    ]);
    expect(manager.resolvePluginAsset("acme.demo", "web.js")?.pluginName).toBe("acme.demo");
    expect(manager.resolvePluginAsset("acme.demo", "../plugins.lock.json")).toBeNull();

    // Discovery activates server entry and collects verified skills directory.
    const discovered = await discoverAndActivatePlugins({
      dataDir,
      host,
    });
    expect(discovered.issues).toHaveLength(0);
    expect(discovered.loaded).toHaveLength(1);
    expect(discovered.skillPaths).toHaveLength(1);
    expect(discovered.skillPaths[0]?.endsWith(join("acme.demo", "skills"))).toBe(true);
    expect(host.ownsOperation("acme.demo", "acme.demo.ping")).toBe(true);
    expect(host.ownsOperation("acme.other", "acme.demo.ping")).toBe(false);

    // Disabling hides web assets immediately.
    manager.setEnabled("acme.demo", false);
    expect(manager.listWebPlugins()).toEqual([]);
    expect(manager.resolvePluginAsset("acme.demo", "web.js")).toBeNull();

    // Removing deletes copied directory and lock entry.
    manager.remove("acme.demo");
    expect(manager.listInstalled()).toEqual([]);
    expect(existsSync(join(dataDir, "plugins", "acme.demo"))).toBe(false);
  });
});
