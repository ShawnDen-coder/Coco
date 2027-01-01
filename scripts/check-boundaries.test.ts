import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkBoundaries } from "./check-boundaries.mjs";

function withTempRepo(files: Record<string, string>, fn: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "coco-boundaries-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(root, relPath);
      mkdirSync(join(fullPath, ".."), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("checkBoundaries", () => {
  it("includes delivery plugins and Electron in the source graph", () => {
    const files = {
      "examples/plugin-sample/src/plugin.json": "{}",
      "examples/plugin-sample/src/web.ts":
        'import type {Host} from "@coco/plugin-sdk/renderer";export type {A} from "./contract.js"',
      "examples/plugin-sample/src/contract.ts": "export type A = number",
      "apps/desktop/main/a.ts": 'import type {B} from "./b.js";export type A=B',
      "apps/desktop/main/b.ts": "export type B = number",
    };
    withTempRepo(files, (root) => expect(checkBoundaries(root)).toEqual([]));
    withTempRepo(
      {
        ...files,
        "examples/plugin-sample/src/contract.ts":
          'import type {B} from "@coco/runtime/rpc";export type {A} from "./web.js"',
        "apps/desktop/main/b.ts": 'export type {A as B} from "./a.js"',
      },
      (root) => {
        const issues = checkBoundaries(root).join("\n");
        expect(issues).toContain("public SDK");
        expect(issues).toContain("circular dependency in plugin");
        expect(issues).toContain("circular dependency in electron");
      },
    );
  });
  it("keeps resource rules free of storage and drafts independent of adapters", () => {
    withTempRepo(
      {
        "packages/runtime/src/domain/resource-draft.ts":
          'import {AppError} from "../errors.js"; import type {Page} from "./resource-catalog.js";',
        "packages/runtime/src/domain/resource-execution.ts":
          'import "drizzle-orm"; import type {Db} from "./storage/db.js"; import "./ui-action-state.js";',
      },
      (root) =>
        expect(
          checkBoundaries(root).filter((s) => s.includes("forbidden resource dependency")),
        ).toHaveLength(3),
    );
  });
  it("keeps app protocol independent of host, SDK and platform APIs", () => {
    const files = {
      "packages/app-protocol/src/index.ts": 'export * from "./links.js";',
      "packages/app-protocol/src/links.ts": "export const prefix = 'coco://ui/';",
    };
    withTempRepo(files, (root) => expect(checkBoundaries(root)).toEqual([]));
    withTempRepo(
      {
        ...files,
        "packages/app-protocol/src/bad.ts":
          'import "node:path"; import type { X } from "@coco/plugin-sdk"; import "react";',
      },
      (root) =>
        expect(checkBoundaries(root).filter((v) => v.includes("dependency-free"))).toHaveLength(3),
    );
  });

  it("rejects isolated type cycles via aliases, reexports and import expressions", () => {
    withTempRepo(
      {
        "apps/desktop/tsconfig.json": JSON.stringify({
          compilerOptions: { paths: { "@/*": ["./renderer/*"] } },
        }),
        "apps/desktop/renderer/alone.ts": 'export type { B } from "@/nested";',
        "apps/desktop/renderer/nested/index.ts": 'export type B=import("../alone").B;',
        "packages/runtime/src/left.ts": 'import type { B } from "./right.js";export type A=B',
        "packages/runtime/src/right.ts": 'export type {A as B} from "./left.js";',
      },
      (root) => {
        const cycles = checkBoundaries(root).filter((issue) =>
          issue.includes("circular dependency"),
        );
        expect(cycles).toHaveLength(2);
        expect(cycles.join(" ")).toContain("renderer/alone");
        expect(cycles.join(" ")).toContain("runtime/src/left");
      },
    );
  });
  it("resolves configured aliases for cycles and runtime edges without treating types as values", () => {
    const config = JSON.stringify({
      compilerOptions: {
        paths: { "@/*": ["./renderer/*"], "core/*": ["../../packages/runtime/src/*"] },
      },
    });
    const files = {
      "apps/desktop/tsconfig.json": config,
      "packages/runtime/src/rpc/router.ts": "export const router={};",
      "apps/desktop/renderer/a.ts": 'export { b } from "@/b";',
      "apps/desktop/renderer/b.ts":
        'import type { router } from "@coco/runtime/rpc";export const b=1;',
    };
    withTempRepo(files, (root) => expect(checkBoundaries(root)).toEqual([]));
    withTempRepo(
      { ...files, "apps/desktop/renderer/b.ts": 'import "@/a";import "core/rpc/router";' },
      (root) => {
        const issues = checkBoundaries(root);
        expect(issues.some((issue) => issue.includes("circular dependency"))).toBe(true);
        expect(issues.some((issue) => issue.includes("private module"))).toBe(true);
      },
    );
  });
  it("allows type-only import of @coco/runtime/rpc in the renderer", () => {
    withTempRepo(
      {
        "apps/desktop/renderer/orpc.ts":
          'import type { AppRouterClient } from "@coco/runtime/rpc";\nexport type C = AppRouterClient;\n',
        "packages/runtime/src/rpc/router.ts": "export type AppRouterClient = unknown;\n",
      },
      (root) => {
        expect(checkBoundaries(root)).toEqual([]);
      },
    );
  });

  it("blocks value imports of @coco/runtime/rpc in the renderer", () => {
    withTempRepo(
      {
        "apps/desktop/renderer/orpc.ts": 'import { appRouter } from "@coco/runtime/rpc";\n',
        "packages/runtime/src/rpc/router.ts": "export const appRouter = {};\n",
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(1);
        expect(result[0]).toContain("import type");
      },
    );
  });

  it("blocks node built-in and server packages in the renderer", () => {
    withTempRepo(
      {
        "apps/desktop/renderer/bad.ts":
          'import { readFileSync } from "node:fs";\nimport { Hono } from "hono";\n',
      },
      (root) => {
        expect(checkBoundaries(root).length).toBe(2);
      },
    );
  });

  it("blocks the runtime from importing the renderer", () => {
    withTempRepo(
      {
        "packages/runtime/src/bad.ts":
          'import { App } from "../../../apps/desktop/renderer/App";\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(1);
        expect(result[0]).toContain("package cannot import app");
      },
    );
  });

  it("allows domain importing shared connector contract types only", () => {
    withTempRepo(
      {
        "packages/runtime/src/domain/registry.ts":
          'import type { ConnectorDescriptor } from "../connectors/types.js";\nexport type D = ConnectorDescriptor;\n',
        "packages/runtime/src/connectors/types.ts": "export interface ConnectorDescriptor {}\n",
      },
      (root) => {
        expect(checkBoundaries(root)).toEqual([]);
      },
    );
  });

  it("isolates preload, desktop host and runtime package entry points", () => {
    withTempRepo(
      {
        "apps/desktop/main/main.ts": 'import "@coco/runtime/environment";import "../renderer/App";',
        "apps/desktop/preload/index.cts": 'import "@coco/runtime";',
        "apps/desktop/runtime/index.ts":
          'import "@coco/runtime";import "@orpc/server/message-port";',
        "apps/desktop/renderer/app.ts":
          'import "electron";import type {} from "@coco/runtime/dist/private";',
        "packages/openui-catalog/src/index.ts": 'import "react";',
      },
      (root) => expect(checkBoundaries(root)).toHaveLength(5),
    );
  });
  it("blocks domain importing concrete connector implementations", () => {
    withTempRepo(
      {
        "packages/runtime/src/domain/registry.ts":
          'import { sgClient } from "../connectors/shotgrid/client.js";\nexport const c = sgClient;\n',
        "packages/runtime/src/connectors/shotgrid/client.ts": "export const sgClient = {};\n",
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(1);
        expect(result[0]).toContain("domain kernel must not import concrete connector");
      },
    );
  });

  it("blocks domain importing HTTP or oRPC transport packages", () => {
    withTempRepo(
      {
        "packages/runtime/src/domain/bad.ts":
          'import { Hono } from "hono";\nimport { os } from "@orpc/server";\nexport { Hono, os };\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(2);
        expect(result[0]).toContain("transport-agnostic");
      },
    );
  });

  it("keeps packages/runtime/src/types pure and free of upper-layer or node imports", () => {
    withTempRepo(
      {
        "packages/runtime/src/types/ok.ts":
          'import { z } from "zod";\nexport const X = z.string();\n',
        "packages/runtime/src/types/bad.ts":
          'import { readFileSync } from "node:fs";\nimport { x } from "../domain/x.js";\nexport { readFileSync, x };\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(2);
        expect(result.every((v) => v.includes("base types"))).toBe(true);
      },
    );
  });

  it("blocks domain importing outer runtime layers and detects circular dependencies", () => {
    withTempRepo(
      {
        "packages/runtime/src/rpc/router.ts": "export const router = {};\n",
        "packages/runtime/src/domain/bad.ts":
          'import { router } from "../rpc/router.js";\nexport { router };\n',
        "apps/desktop/renderer/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
        "apps/desktop/renderer/b.ts": 'import { a } from "./a";\nexport const b = a;\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.some((v) => v.includes("outer layer"))).toBe(true);
        expect(result.some((v) => v.includes("circular dependency"))).toBe(true);
      },
    );
  });
});
