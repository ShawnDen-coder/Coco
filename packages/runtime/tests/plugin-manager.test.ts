import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPluginDirectory } from "@coco/plugin-sdk/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConnectorRegistry } from "../src/domain/connector-registry.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { discoverAndActivatePlugins } from "../src/domain/plugin-discovery.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { createPluginManager } from "../src/domain/plugin-manager.js";
import { signal } from "./resource-fixture.js";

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
  mkdirSync(join(dir, "web"), { recursive: true });
  writeFileSync(join(dir, "web", "theme.js"), "export const THEME = 'sky';\n");
  writeFileSync(join(dir, "web", "secret.json"), '{"nope":true}\n');
  writeFileSync(join(dir, "skills", "demo", "SKILL.md"), "# Demo skill\n");
}

describe("PluginManager & skillPaths discovery", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verifies existing base64 locks for discovery and web assets without trusting later edits", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "coco-legacy-plugin-"));
    tempDirs.push(dataDir);
    const dir = join(dataDir, "plugins", "acme.demo");
    writeSamplePlugin(dir);
    writeFileSync(join(dir, "web", "large.bin"), Buffer.alloc(131_075, 0xfe));
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile())
      .map((file) => relative(dir, join(file.parentPath, file.name)).replaceAll("\\", "/"))
      .sort();
    const legacy = files.map(
      (name) => `${name}\n${readFileSync(join(dir, name)).toString("base64")}`,
    );
    const checksum = createHash("sha256").update(legacy.join("\n--\n")).digest("hex");
    const entry = {
      name: "acme.demo",
      dir: "acme.demo",
      version: "0.1.0",
      enabled: true,
      checksum,
    };
    const lockPath = join(dataDir, "plugins.lock.json");
    const lock = JSON.stringify({ version: 1, plugins: [entry] });
    writeFileSync(lockPath, lock);
    const createHost = () => createPluginHost({ operations: createOperationRegistry() });
    const host = createHost();
    const manager = createPluginManager({ dataDir, host });
    const discovered = await discoverAndActivatePlugins({ dataDir, host });
    expect(discovered.issues).toEqual([]);
    expect(host.ownsOperation(entry.name, "acme.demo.ping")).toBe(true);
    expect(manager.listWebPlugins()[0]?.entryUrl).toContain(checksum);
    expect(manager.resolvePluginAsset(entry.name, "web/theme.js", checksum)).not.toBeNull();
    expect(readFileSync(lockPath, "utf8")).toBe(lock);

    writeFileSync(join(dir, "web", "theme.js"), "// changed");
    const rejected = await discoverAndActivatePlugins({ dataDir, host: createHost() });
    expect(rejected.issues[0]?.reason).toBe("checksum_mismatch");
    expect(manager.listWebPlugins()).toEqual([]);
    expect(manager.resolvePluginAsset(entry.name, "web/theme.js", checksum)).toBeNull();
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
        entryUrl: `coco://app/plugins/acme.demo/${installed.entry.checksum}/web.js`,
      },
    ]);
    expect(manager.resolvePluginAsset("acme.demo", "web.js")?.pluginName).toBe("acme.demo");
    expect(manager.resolvePluginAsset("acme.demo", "web.js", "old")).toBeNull();
    expect(manager.resolvePluginAsset("acme.demo", "web/theme.js")?.pluginName).toBe("acme.demo");
    expect(manager.resolvePluginAsset("acme.demo", "web/secret.json")).toBeNull();
    expect(manager.resolvePluginAsset("acme.demo", "skills/demo/SKILL.md")).toBeNull();
    expect(manager.resolvePluginAsset("acme.demo", "server.js")).toBeNull();
    expect(manager.resolvePluginAsset("acme.demo", "plugin.json")).toBeNull();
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

  it("hot reloads legacy JavaScript workspace plugins without replacing the install or caching server children", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-plugin-dev-"));
    tempDirs.push(root);
    const catalog = join(root, "packages");
    const source = join(catalog, "plugin-demo");
    const dataDir = join(root, "data");
    writeSamplePlugin(source);
    const server = join(source, "server.js");
    const helper = join(source, "server", "helper.js");
    mkdirSync(join(source, "server"));
    writeFileSync(helper, 'export const label = "installed"');
    writeFileSync(
      server,
      'import { label } from "./server/helper.js";\n' +
        readFileSync(server, "utf8").replace('description: "ping"', "description: label"),
    );
    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const manager = createPluginManager({ dataDir, host, catalogDirs: [catalog] });
    const { entry } = await manager.hotInstallFromDir(source);
    const lock = join(dataDir, "plugins.lock.json");
    const originalLock = readFileSync(lock, "utf8");
    const operation = () => operations.get("acme.demo.ping");
    writeFileSync(helper, 'export const label = "startup"');
    expect(operation()?.description).toBe("installed");
    const changed = vi.fn();
    const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000 });
    const stop = await manager.watchDevelopmentPlugins(changed);
    try {
      expect(operation()?.description).toBe("startup");
      const serverBefore = operation();
      const webBefore = manager.listWebPlugins()[0]?.entryUrl;
      writeFileSync(join(source, "web", "theme.js"), 'export const THEME = "night"');
      await wait(() => expect(manager.listWebPlugins()[0]?.entryUrl).not.toBe(webBefore));
      expect(operation()).toBe(serverBefore);
      expect(manager.resolvePluginAsset(entry.name, "web.js", entry.checksum)).toBeNull();
      expect(manager.resolvePluginAsset(entry.name, "server/helper.js")).toBeNull();
      const current = manager.listWebPlugins();
      writeFileSync(helper, "export const label = ;");
      await wait(() => expect(changed).toHaveBeenCalledWith(expect.stringContaining("acme.demo")));
      expect(operation()).toBe(serverBefore);
      expect(manager.listWebPlugins()).toEqual(current);
      writeFileSync(helper, 'export const label = "middle"');
      writeFileSync(helper, 'export const label = "final"');
      await wait(() => expect(operation()?.description).toBe("final"));
      expect(readFileSync(lock, "utf8")).toBe(originalLock);
      expect(
        readFileSync(join(dataDir, "plugins", entry.dir, "server", "helper.js"), "utf8"),
      ).toContain("installed");
      manager.setEnabled(entry.name, false);
      writeFileSync(helper, 'export const label = "disabled"');
      expect(manager.listWebPlugins()).toEqual([]);
      expect(operation()).toBeUndefined();
      manager.setEnabled(entry.name, true);
      await wait(() => expect(operation()?.description).toBe("disabled"));
      // Remove during a real asynchronous module import. The late result must
      // not restore the operation or recreate the removed plugin.
      const marker = join(root, "importing");
      writeFileSync(
        helper,
        `
        import { writeFileSync } from "node:fs";
        writeFileSync(${JSON.stringify(marker)}, "ready");
        await new Promise(resolve => setTimeout(resolve, 300));
        export const label = "removed";
      `,
      );
      await wait(() => expect(existsSync(marker)).toBe(true));
      manager.remove(entry.name);
      expect(manager.listInstalled()).toEqual([]);
    } finally {
      await stop();
    }
    expect(operation()).toBeUndefined();
    expect(host.isLoaded(entry.name)).toBe(false);
  }, 15000);

  it("rejects a linked plugin directory before copying or activating it", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-plugin-link-"));
    tempDirs.push(root);
    const source = join(root, "source");
    writeSamplePlugin(source);
    symlinkSync(
      join(source, "skills"),
      join(source, "linked"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const host = createPluginHost({ operations: createOperationRegistry() });
    const manager = createPluginManager({ dataDir: join(root, "data"), host });
    await expect(manager.hotInstallFromDir(source)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(manager.listInstalled()).toEqual([]);
    expect(host.isLoaded("acme.demo")).toBe(false);
  });

  it.each([
    ["shotgrid", "authStatus", "cli.js", "auth-card.js"],
    ["weather", "current", "open-meteo.js", "widgets.js"],
    ["planner", "snapshot", undefined, "workbench.js"],
  ] as const)(
    "loads installed %s facets without exposing server modules",
    async (plugin, operation, serverModule, webModule) => {
      const dataDir = mkdtempSync(join(tmpdir(), "coco-installed-"));
      tempDirs.push(dataDir);
      const host = createPluginHost({ operations: createOperationRegistry() });
      const catalog = join(import.meta.dirname, "../../../packages");
      const manager = createPluginManager({
        dataDir,
        host,
        allowReserved: true,
        catalogDirs: [catalog],
      });
      const name = `studio.${plugin}`;
      const source = manager.listAvailable().find((entry) => entry.name === name)?.sourceDir;
      if (!source) throw Error(`Missing ${name} in plugin catalog`);
      expect(source).toBe(join(catalog, `plugin-${plugin}`, "dist"));
      const installed = await manager.hotInstallFromDir(source);
      expect(installed.hotLoaded).toBe(true);
      expect(host.ownsOperation(name, `${name}.${operation}`)).toBe(true);
      expect(manager.resolvePluginAsset(name, "server.js")).toBeNull();
      if (serverModule)
        expect(manager.resolvePluginAsset(name, `server/${serverModule}`)).toBeNull();
      expect(manager.resolvePluginAsset(name, `web/${webModule}`)?.pluginName).toBe(name);
      const entry = manager.resolvePluginAsset(name, "web.js");
      if (!entry) throw new Error("Missing installed web facet");
      const web = await import(/* @vite-ignore */ pathToFileURL(entry.absPath).href);
      expect(web.webFacet.name).toBe(name);
    },
  );

  it("hot-installs and logically toggles server/web plugins without restart", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-plugin-hot-"));
    tempDirs.push(root);
    const dataDir = join(root, "data");
    const sourceDir = join(root, "source-hot");
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(
      join(sourceDir, "plugin.json"),
      JSON.stringify({
        name: "acme.hot",
        version: "0.1.0",
        title: "Hot Demo",
        description: "No restart plugin",
        capabilities: {
          contract: "./contract.js",
          server: "./server.mjs",
          web: "./web.js",
        },
      }),
    );
    writeFileSync(join(sourceDir, "contract.js"), 'export const PLUGIN_NAME = "acme.hot";\n');
    writeFileSync(
      join(sourceDir, "server.mjs"),
      `export const serverFacet = {
  name: "acme.hot",
  version: "0.1.0",
  declare(builder) {
    builder.operation({
      operationId: "acme.hot.ping",
      description: "ping",
      system: "acme.hot",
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
      join(sourceDir, "web.js"),
      "export default { name: 'acme.hot', version: '0.1.0', declare() {} };\n",
    );

    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const manager = createPluginManager({ dataDir, host });

    const installed = await manager.hotInstallFromDir(sourceDir);
    expect(installed.hotLoaded).toBe(true);
    expect(installed.requiresRestart).toBe(false);
    expect(manager.isRestartRequired()).toBe(false);
    expect(host.isLoaded("acme.hot")).toBe(true);
    expect(host.ownsOperation("acme.hot", "acme.hot.ping")).toBe(true);
    expect(manager.resolvePluginAsset("acme.hot", "contract.js")?.pluginName).toBe("acme.hot");
    expect(manager.resolvePluginAsset("acme.hot", "server.mjs")).toBeNull();
    expect(manager.resolvePluginAsset("acme.hot", "plugin.json")).toBeNull();

    // Logical disable suspends runtime registrations while keeping plugin preloaded.
    const disabled = manager.setEnabled("acme.hot", false);
    expect(disabled.requiresRestart).toBe(false);
    expect(manager.isPluginEnabled("acme.hot")).toBe(false);
    expect(host.isLoaded("acme.hot")).toBe(true);
    expect(host.ownsOperation("acme.hot", "acme.hot.ping")).toBe(false);
    expect(manager.listInstalled()[0]).toMatchObject({
      name: "acme.hot",
      enabled: false,
      loaded: true,
      activated: false,
    });

    // Re-enabling activates synchronously from cache with zero restart.
    const reEnabled = manager.setEnabled("acme.hot", true);
    expect(reEnabled.requiresRestart).toBe(false);
    expect(manager.isPluginEnabled("acme.hot")).toBe(true);
    expect(host.ownsOperation("acme.hot", "acme.hot.ping")).toBe(true);

    // Replacing a server+web package with a web-only revision must retire v1.
    writeFileSync(
      join(sourceDir, "plugin.json"),
      JSON.stringify({
        name: "acme.hot",
        version: "0.2.0",
        title: "Hot Demo",
        description: "Web only",
        capabilities: { web: "./web.js", contract: "./contract.js" },
      }),
    );
    writeFileSync(
      join(sourceDir, "web.js"),
      "export default {name:'acme.hot',version:'0.2.0',declare(){}};",
    );
    expect((await manager.hotInstallFromDir(sourceDir)).hotLoaded).toBe(true);
    expect(host.isLoaded("acme.hot")).toBe(false);
    manager.setEnabled("acme.hot", false);
    expect(operations.get("acme.hot.ping")).toBeUndefined();
    const removed = manager.remove("acme.hot");
    expect(removed.requiresRestart).toBe(false);
    expect(host.isLoaded("acme.hot")).toBe(false);
  });

  it("keeps the previously active plugin live and reports hotLoadError when an upgrade fails to load", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-plugin-keep-live-"));
    tempDirs.push(root);
    const dataDir = join(root, "data");
    const sourceDir = join(root, "plugin-demo");
    writeSamplePlugin(sourceDir);

    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const manager = createPluginManager({ dataDir, host });

    const v1 = await manager.hotInstallFromDir(sourceDir);
    expect(v1.hotLoaded).toBe(true);
    expect(host.ownsOperation("acme.demo", "acme.demo.ping")).toBe(true);

    writeFileSync(
      join(sourceDir, "plugin.json"),
      JSON.stringify({
        name: "acme.demo",
        version: "0.2.0",
        title: "Demo",
        description: "Broken upgrade",
        capabilities: {
          server: "./server.js",
          web: "./web.js",
          skills: "./skills",
        },
      }),
    );
    writeFileSync(join(sourceDir, "server.js"), "export const broken = ;\n");

    const v2 = await manager.hotInstallFromDir(sourceDir);
    expect(v2.hotLoaded).toBe(false);
    expect(v2.requiresRestart).toBe(true);
    expect(v2.hotLoadError).toBeTruthy();
    expect(host.ownsOperation("acme.demo", "acme.demo.ping")).toBe(true);
    expect(manager.listInstalled()[0]?.checksum).toBe(v1.entry.checksum);
    expect(manager.resolvePluginAsset(v1.entry.name, "web.js", v1.entry.checksum)).not.toBeNull();
  });

  it("upgrades transitive imports and preserves the live revision while a connector is busy", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-revision-"));
    tempDirs.push(root);
    const catalog = join(root, "packages");
    const source = join(catalog, "plugin-demo");
    const dataDir = join(root, "data");
    writeSamplePlugin(source);
    const server = join(source, "server.js");
    const helper = join(source, "server", "helper.js");
    mkdirSync(join(source, "server"));
    writeFileSync(helper, 'export const label = "installed"');
    writeFileSync(
      server,
      'import { label } from "./server/helper.js";\n' +
        readFileSync(server, "utf8").replace('description: "ping"', "description: label"),
    );
    const operations = createOperationRegistry();
    const connectors = createConnectorRegistry({
      credentialPort: {
        isAvailable: () => true,
        resolve: async ({ system, scope, mode }) => ({ system, scope, mode, value: "fixture" }),
      },
    });
    const host = createPluginHost({ operations, connectors });
    const manager = createPluginManager({ dataDir, host });
    const first = await manager.hotInstallFromDir(source);
    const name = first.entry.name;
    writeFileSync(helper, 'export const label = "next"');
    const next = await manager.hotInstallFromDir(source);
    expect(next.hotLoaded).toBe(true);
    expect(operations.get("acme.demo.ping")?.description).toBe("next");
    connectors.register(
      {
        system: "fixture",
        credentialMode: "server_secret",
        supportedScopes: ["*"],
        maxConcurrency: 1,
        rateLimitPerMinute: 60,
        requestTimeoutMs: 5000,
      },
      { ownerId: name },
    );
    const ready = signal(),
      done = signal();
    const read = connectors.runRead("fixture", "demo", async () => {
      ready.resolve();
      await done.promise;
    });
    await ready.promise;
    try {
      for (const change of [() => manager.setEnabled(name, false), () => manager.remove(name)]) {
        expect(change).toThrow(/in-flight/);
        expect(manager.isPluginEnabled(name)).toBe(true);
        expect(host.ownsOperation(name, "acme.demo.ping")).toBe(true);
      }
    } finally {
      done.resolve();
      await read;
    }
    manager.setEnabled(name, false);
    expect(manager.isPluginEnabled(name)).toBe(false);
    expect(host.ownsOperation(name, "acme.demo.ping")).toBe(false);
  });
  it.each([120, 121])("checks title length %i consistently before activation", (length) => {
    const root = mkdtempSync(join(tmpdir(), "coco-title-"));
    tempDirs.push(root);
    writeSamplePlugin(root);
    const path = join(root, "plugin.json");
    writeFileSync(
      path,
      JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), title: "a".repeat(length) }),
    );
    const host = createPluginHost({ operations: createOperationRegistry() });
    const load = () => host.loadManifestFromDir(root);
    if (length === 120) expect(load).not.toThrow();
    else expect(load).toThrow();
    expect(
      checkPluginDirectory(root, { manifestOnly: true, requirePackageJson: false }).length === 0,
    ).toBe(length === 120);
  });
});
