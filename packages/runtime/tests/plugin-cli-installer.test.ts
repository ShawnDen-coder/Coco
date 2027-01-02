import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupPluginCliTools,
  createPluginCliInstaller,
  managedCliInstallDir,
  resolveManagedCliEntry,
} from "../src/domain/plugin-cli-installer.js";
import { parsePluginManifest } from "../src/domain/plugin-manifest.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("plugin CLI dependencies", () => {
  it("parses valid cliDependencies and rejects unsafe package specs or entry paths", () => {
    const valid = parsePluginManifest({
      $schema: "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json",
      name: "studio.demo",
      version: "1.0.0",
      extensions: {
        "com.coco.desktop": {
          cliDependencies: [
            {
              id: "demo-cli",
              package: "demo-cli",
              bin: "demo",
              entryScript: "dist/main.js",
              minNodeMajor: 22,
            },
          ],
        },
      },
    });
    expect(valid.cliDependencies).toEqual([
      {
        id: "demo-cli",
        package: "demo-cli",
        bin: "demo",
        entryScript: "dist/main.js",
        minNodeMajor: 22,
      },
    ]);

    expect(() =>
      parsePluginManifest({
        name: "studio.demo",
        version: "1.0.0",
        title: "Demo",
        description: "Bad package URL",
        cliDependencies: [{ id: "bad", package: "https://evil.example/pkg.tgz", bin: "bad" }],
      }),
    ).toThrow(/Invalid npm package name/);

    expect(() =>
      parsePluginManifest({
        name: "studio.demo",
        version: "1.0.0",
        title: "Demo",
        description: "Bad entry",
        cliDependencies: [
          { id: "bad", package: "demo-cli", bin: "demo", entryScript: "../escape.js" },
        ],
      }),
    ).toThrow(/entryScript/);
  });

  it("installs into isolated stateDir/tools, verifies Node major and entry script, and cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-cli-inst-"));
    dirs.push(root);
    const dep = {
      id: "shotgrid-cli",
      package: "shotgrid-cli",
      bin: "shotgrid",
      entryScript: "dist/main.js",
      minNodeMajor: 22,
    };
    const stateDir = join(root, "studio.shotgrid");
    const installDir = managedCliInstallDir(stateDir, dep.id);
    const calls: Array<{ command: string; args: string[] }> = [];

    const runProcess = vi.fn(async (command: string, args: string[]) => {
      calls.push({ command, args });
      if (args[0] === "-v") {
        return { exitCode: 0, stdout: "v22.14.0\n", stderr: "" };
      }
      const entry = join(installDir, "node_modules", "shotgrid-cli", "dist", "main.js");
      mkdirSync(join(installDir, "node_modules", "shotgrid-cli", "dist"), { recursive: true });
      writeFileSync(entry, "// stub cli", "utf8");
      return { exitCode: 0, stdout: "added 1 package", stderr: "" };
    });

    const installer = createPluginCliInstaller({
      pluginStateRootDir: root,
      stripEnv: (env) => {
        delete env.COCO_ACCESS_TOKEN;
      },
      runProcess,
    });

    const res = await installer.install({ pluginName: "studio.shotgrid", dep });
    expect(res).toEqual({ ok: true, installDir });
    expect(calls[1]?.args).toEqual(
      expect.arrayContaining([
        "install",
        "--prefix",
        installDir,
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        "shotgrid-cli",
      ]),
    );
    expect(resolveManagedCliEntry(stateDir, dep)).toBe(
      join(installDir, "node_modules", "shotgrid-cli", "dist", "main.js"),
    );

    cleanupPluginCliTools(root, "studio.shotgrid");
    expect(existsSync(installDir)).toBe(false);
  });

  it("reports clear errors when Node version is too low or npm is unavailable", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-cli-err-"));
    dirs.push(root);
    const dep = {
      id: "shotgrid-cli",
      package: "shotgrid-cli",
      bin: "shotgrid",
      entryScript: "dist/main.js",
      minNodeMajor: 22,
    };

    const lowNode = createPluginCliInstaller({
      pluginStateRootDir: root,
      runProcess: async (_cmd, args) =>
        args[0] === "-v"
          ? { exitCode: 0, stdout: "v20.11.0\n", stderr: "" }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(await lowNode.install({ pluginName: "studio.shotgrid", dep })).toMatchObject({
      ok: false,
      code: "NODE_VERSION_TOO_LOW",
    });

    const noNpm = createPluginCliInstaller({
      pluginStateRootDir: root,
      runProcess: async (_cmd, args) =>
        args[0] === "-v"
          ? { exitCode: 0, stdout: "v22.14.0\n", stderr: "" }
          : { exitCode: null, stdout: "", stderr: "", spawnError: "spawn npm ENOENT" },
    });
    expect(await noNpm.install({ pluginName: "studio.shotgrid", dep })).toMatchObject({
      ok: false,
      code: "NPM_UNAVAILABLE",
    });
  });
});
