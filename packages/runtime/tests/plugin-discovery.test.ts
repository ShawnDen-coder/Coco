import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createOperationRegistry } from "../src/domain/operations.js";
import {
  computePluginChecksum,
  discoverAndActivatePlugins,
} from "../src/domain/plugin-discovery.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";

function writeSamplePlugin(
  pluginsRoot: string,
  folder: string,
  manifest: Record<string, unknown>,
  serverSource: string,
) {
  const dir = join(pluginsRoot, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
  writeFileSync(join(dir, "server.mjs"), serverSource, "utf8");
  return dir;
}

describe("discoverAndActivatePlugins", () => {
  it("returns empty when plugins.lock.json is absent", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "coco-discover-empty-"));
    try {
      const host = createPluginHost({ operations: createOperationRegistry() });
      const res = await discoverAndActivatePlugins({ dataDir, host });
      expect(res).toEqual({ loaded: [], issues: [], skillPaths: [], pluginDirs: [] });
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("loads verified plugins, blocks tampered/escaping/disabled ones, and isolates failures", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "coco-discover-"));
    const pluginsRoot = join(dataDir, "plugins");
    mkdirSync(pluginsRoot, { recursive: true });

    try {
      const goodManifest = {
        name: "acme.good",
        version: "0.1.0",
        title: "Acme Good",
        description: "Verified plugin",
        capabilities: { server: "./server.mjs" },
      };
      const goodDir = writeSamplePlugin(
        pluginsRoot,
        "acme-good",
        goodManifest,
        `export default {
          name: "acme.good",
          version: "0.1.0",
          declare(builder) {
            builder.operation({
              operationId: "acme.good.ping",
              description: "Ping",
              system: "acme",
              declaredRiskLevel: "read",
              hasWrites: false,
              inputSchema: { safeParse: (v) => ({ success: true, data: v }) },
              preview: async () => ({ targetUris: [], preimageHash: "h", diffs: [], affectedRows: 0 }),
              execute: async () => ({ outcome: "confirmed", data: { ok: true } }),
            });
          },
        };\n`,
      );
      const goodChecksum = computePluginChecksum(goodDir, goodManifest);

      const tamperedManifest = {
        name: "acme.tampered",
        version: "0.1.0",
        title: "Tampered",
        description: "Will fail checksum",
        capabilities: { server: "./server.mjs" },
      };
      const tamperedDir = writeSamplePlugin(
        pluginsRoot,
        "acme-tampered",
        tamperedManifest,
        "export default { name: 'acme.tampered', version: '0.1.0', declare() {} };\n",
      );
      const originalChecksum = computePluginChecksum(tamperedDir, tamperedManifest);
      writeFileSync(join(tamperedDir, "server.mjs"), "throw new Error('tampered!');\n", "utf8");

      const badExportManifest = {
        name: "acme.badexport",
        version: "0.1.0",
        title: "Bad Export",
        description: "Missing facet export",
        capabilities: { server: "./server.mjs" },
      };
      const badExportDir = writeSamplePlugin(
        pluginsRoot,
        "acme-badexport",
        badExportManifest,
        "export const notAFacet = 123;\n",
      );
      const badExportChecksum = computePluginChecksum(badExportDir, badExportManifest);

      writeFileSync(
        join(dataDir, "plugins.lock.json"),
        JSON.stringify({
          version: 1,
          plugins: [
            {
              name: "acme.good",
              version: "0.1.0",
              dir: "acme-good",
              enabled: true,
              checksum: goodChecksum,
            },
            {
              name: "acme.tampered",
              version: "0.1.0",
              dir: "acme-tampered",
              enabled: true,
              checksum: originalChecksum,
            },
            {
              name: "acme.escape",
              version: "0.1.0",
              dir: "../escape",
              enabled: true,
              checksum: "a".repeat(64),
            },
            {
              name: "acme.disabled",
              version: "0.1.0",
              dir: "acme-disabled",
              enabled: false,
              checksum: "b".repeat(64),
            },
            {
              name: "acme.badexport",
              version: "0.1.0",
              dir: "acme-badexport",
              enabled: true,
              checksum: badExportChecksum,
            },
          ],
        }),
        "utf8",
      );

      const operations = createOperationRegistry();
      const host = createPluginHost({ operations });
      const importSpy = vi.fn(
        async (absPath: string) =>
          (await import(/* @vite-ignore */ `file:///${absPath.replaceAll("\\", "/")}`)) as Record<
            string,
            unknown
          >,
      );

      const result = await discoverAndActivatePlugins({
        dataDir,
        pluginsRootDir: pluginsRoot,
        host,
        importModule: importSpy,
      });

      expect(result.loaded).toHaveLength(1);
      expect(result.loaded[0]?.name).toBe("acme.good");
      expect(operations.get("acme.good.ping")).toBeDefined();

      // Tampered plugin must NEVER be imported.
      expect(importSpy.mock.calls.some(([p]) => String(p).includes("acme-tampered"))).toBe(false);

      const reasonByName = Object.fromEntries(result.issues.map((i) => [i.name, i.reason]));
      expect(reasonByName).toEqual({
        "acme.tampered": "checksum_mismatch",
        "acme.escape": "path_escape",
        "acme.disabled": "disabled",
        "acme.badexport": "invalid_entry",
      });
      const failed = await discoverAndActivatePlugins({
        dataDir,
        pluginsRootDir: pluginsRoot,
        host,
        importModule: async () => {
          throw new Error("Plugin dependency must export a ServerPluginFacet");
        },
      });
      expect(failed.issues.find((item) => item.name === "acme.badexport")?.reason).toBe(
        "load_error",
      );
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("preloads verified disabled plugins into host cache when loadDisabled is true", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "coco-discover-preload-"));
    const pluginsRoot = join(dataDir, "plugins");
    mkdirSync(pluginsRoot, { recursive: true });
    try {
      const manifest = {
        name: "acme.preloaded",
        version: "0.1.0",
        title: "Preloaded",
        description: "Disabled initially, toggled live",
        capabilities: { server: "./server.mjs" },
      };
      const dir = writeSamplePlugin(
        pluginsRoot,
        "acme-preloaded",
        manifest,
        `export default {
          name: "acme.preloaded",
          version: "0.1.0",
          declare(builder) {
            builder.operation({
              operationId: "acme.preloaded.ping",
              description: "Ping",
              system: "acme",
              declaredRiskLevel: "read",
              hasWrites: false,
              inputSchema: { safeParse: (v) => ({ success: true, data: v }) },
              preview: async () => ({ targetUris: [], preimageHash: "h", diffs: [], affectedRows: 0 }),
              execute: async () => ({ outcome: "confirmed", data: { ok: true } }),
            });
          },
        };\n`,
      );
      const checksum = computePluginChecksum(dir, manifest);
      writeFileSync(
        join(dataDir, "plugins.lock.json"),
        JSON.stringify({
          version: 1,
          plugins: [
            {
              name: "acme.preloaded",
              version: "0.1.0",
              dir: "acme-preloaded",
              enabled: false,
              checksum,
            },
          ],
        }),
        "utf8",
      );

      const operations = createOperationRegistry();
      const host = createPluginHost({ operations });
      const res = await discoverAndActivatePlugins({
        dataDir,
        pluginsRootDir: pluginsRoot,
        host,
        loadDisabled: true,
      });
      expect(res.issues).toEqual([]);
      expect(res.loaded).toEqual([]);
      expect(host.isLoaded("acme.preloaded")).toBe(true);
      expect(host.ownsOperation("acme.preloaded", "acme.preloaded.ping")).toBe(false);

      expect(host.setEnabled("acme.preloaded", true)).toBe(true);
      expect(host.ownsOperation("acme.preloaded", "acme.preloaded.ping")).toBe(true);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
