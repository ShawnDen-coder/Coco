import {
  cpSync,
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolvePluginPackageDir } from "@coco/plugin-sdk/node";
import { expect, it, vi } from "vitest";
import { createOperationRegistry } from "../packages/runtime/src/domain/operations.js";
import { createPluginHost } from "../packages/runtime/src/domain/plugin-loader.js";
import { createPluginManager } from "../packages/runtime/src/domain/plugin-manager.js";
import { buildPlugin, pluginProjects, watchPlugins } from "./build-plugins.mjs";

it("ships native ESM without TypeScript sources or a bundled React runtime", () => {
  const projects = pluginProjects();
  expect(projects.length).toBeGreaterThan(0);
  for (const project of projects) {
    const dist = join(project, "dist");
    expect(resolvePluginPackageDir(project)).toBe(dist);
    expect(
      globSync(["**/*.ts", "**/*.tsx", "**/*.mts", "**/node_modules"], { cwd: dist }),
      project,
    ).toEqual([]);
    const modules = globSync(["**/*.js", "**/*.mjs"], { cwd: dist });
    expect(modules.length, project).toBeGreaterThan(0);
    for (const file of modules) {
      const code = readFileSync(join(dist, file), "utf8");
      expect(code, file).not.toMatch(/(?:from\s*|import\s*\(?\s*)["']react(?:\/|["'])/);
    }
  }
});

it("publishes only complete compiled revisions and preserves the live server on TSX edits", async () => {
  const root = mkdtempSync(join(tmpdir(), "coco-typed-"));
  const template = resolve(import.meta.dirname, "../examples/plugin-hello-ts");
  const catalog = join(root, "packages");
  const project = join(catalog, "plugin-demo");
  const dist = join(project, "dist");
  const view = join(project, "src", "web.tsx");
  const operations = createOperationRegistry();
  const manager = createPluginManager({
    host: createPluginHost({ operations }),
    dataDir: join(root, "data"),
    catalogDirs: [catalog],
  });
  let stopWatch: (() => void) | undefined;
  let stopRuntime: (() => Promise<void>) | undefined;
  try {
    cpSync(join(template, "src"), join(project, "src"), { recursive: true });
    for (const file of ["tsconfig.json", "package.json"])
      cpSync(join(template, file), join(project, file));
    for (const file of ["tsconfig.base.json", "tsconfig.plugin.json"])
      cpSync(resolve(template, "../..", file), join(root, file));
    symlinkSync(join(template, "node_modules"), join(project, "node_modules"), "junction");
    expect(manager.listAvailable()).toEqual([]);
    buildPlugin(project);
    expect(manager.listAvailable()[0]?.sourceDir).toBe(dist);
    expect(existsSync(join(dist, "src"))).toBe(false);
    const original = readFileSync(view, "utf8");
    const output = () => readFileSync(join(dist, "web.js"), "utf8");
    const good = output();
    expect(good).not.toContain("react/jsx-runtime");
    writeFileSync(view, original.replace('name: "Coco"', "name: 42"));
    expect(() => buildPlugin(project)).toThrow(/web.tsx.*TS2322/);
    writeFileSync(view, `${original}\nimport "node:fs";`);
    expect(() => buildPlugin(project)).toThrow(/unsupported plugin import/);
    expect(output()).toBe(good);
    await manager.hotInstallFromDir(dist);
    const changed = vi.fn();
    stopRuntime = await manager.watchDevelopmentPlugins(changed);
    stopWatch = watchPlugins([project]);
    const op = () => operations.get("example.typed-hello.greet");
    const initial = op();
    expect(initial).toBeDefined();
    for (const revision of ["Hello again", "Welcome back"]) {
      const before = manager.listWebPlugins()[0]?.entryUrl;
      writeFileSync(view, original.replace("Say hello", revision));
      await vi.waitFor(
        () => {
          expect(output()).toContain(revision);
          expect(manager.listWebPlugins()[0]?.entryUrl).not.toBe(before);
        },
        { timeout: 10000 },
      );
      expect(op()).toBe(initial);
    }
    const server = join(project, "src", "server.ts");
    writeFileSync(
      server,
      readFileSync(server, "utf8").replace("Greet someone by name", "New description"),
    );
    await vi.waitFor(() => expect(op()?.description).toBe("New description"), { timeout: 10000 });
    expect(op()).not.toBe(initial);
  } finally {
    stopWatch?.();
    await stopRuntime?.();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 45000);
