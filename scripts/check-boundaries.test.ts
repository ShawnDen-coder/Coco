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
  it("resolves configured aliases for cycles and server edges without treating types as values", () => {
    const config = JSON.stringify({
      compilerOptions: { paths: { "@/*": ["./src/*"], "server/*": ["../server/src/*"] } },
    });
    const files = {
      "apps/web/tsconfig.json": config,
      "apps/server/src/rpc/router.ts": "export const router={};",
      "apps/web/src/a.ts": 'export { b } from "@/b";',
      "apps/web/src/b.ts": 'import type { router } from "server/rpc/router";export const b=1;',
    };
    withTempRepo(files, (root) => expect(checkBoundaries(root)).toEqual([]));
    withTempRepo(
      { ...files, "apps/web/src/b.ts": 'import "@/a";import "server/rpc/router";' },
      (root) => {
        const issues = checkBoundaries(root);
        expect(issues.some((issue) => issue.includes("circular dependency"))).toBe(true);
        expect(issues.some((issue) => issue.includes("import type"))).toBe(true);
      },
    );
  });
  it("allows type-only import of apps/server/src/rpc/router from web", () => {
    withTempRepo(
      {
        "apps/web/src/orpc.ts":
          'import type { AppRouterClient } from "../../server/src/rpc/router";\nexport type C = AppRouterClient;\n',
        "apps/server/src/rpc/router.ts": "export type AppRouterClient = unknown;\n",
      },
      (root) => {
        expect(checkBoundaries(root)).toEqual([]);
      },
    );
  });

  it("blocks runtime import of server from web", () => {
    withTempRepo(
      {
        "apps/web/src/orpc.ts": 'import { appRouter } from "../../server/src/rpc/router";\n',
        "apps/server/src/rpc/router.ts": "export const appRouter = {};\n",
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(1);
        expect(result[0]).toContain("import type");
      },
    );
  });

  it("blocks node built-in and server packages in web", () => {
    withTempRepo(
      {
        "apps/web/src/bad.ts":
          'import { readFileSync } from "node:fs";\nimport { Hono } from "hono";\n',
      },
      (root) => {
        expect(checkBoundaries(root).length).toBe(2);
      },
    );
  });

  it("blocks server importing from web", () => {
    withTempRepo(
      {
        "apps/server/src/bad.ts": 'import { App } from "../../web/src/App";\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(1);
        expect(result[0]).toContain("server must not import from web");
      },
    );
  });

  it("allows domain importing shared connector contract types only", () => {
    withTempRepo(
      {
        "apps/server/src/domain/registry.ts":
          'import type { ConnectorDescriptor } from "../connectors/types.js";\nexport type D = ConnectorDescriptor;\n',
        "apps/server/src/connectors/types.ts": "export interface ConnectorDescriptor {}\n",
      },
      (root) => {
        expect(checkBoundaries(root)).toEqual([]);
      },
    );
  });

  it("blocks domain importing concrete connector implementations", () => {
    withTempRepo(
      {
        "apps/server/src/domain/registry.ts":
          'import { sgClient } from "../connectors/shotgrid/client.js";\nexport const c = sgClient;\n',
        "apps/server/src/connectors/shotgrid/client.ts": "export const sgClient = {};\n",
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
        "apps/server/src/domain/bad.ts":
          'import { Hono } from "hono";\nimport { os } from "@orpc/server";\nexport { Hono, os };\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(2);
        expect(result[0]).toContain("transport-agnostic");
      },
    );
  });

  it("keeps apps/server/src/types pure and free of upper-layer or node imports", () => {
    withTempRepo(
      {
        "apps/server/src/types/ok.ts": 'import { z } from "zod";\nexport const X = z.string();\n',
        "apps/server/src/types/bad.ts":
          'import { readFileSync } from "node:fs";\nimport { x } from "../domain/x.js";\nexport { readFileSync, x };\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.length).toBe(2);
        expect(result.every((v) => v.includes("base types"))).toBe(true);
      },
    );
  });

  it("blocks domain importing outer server layers and detects circular dependencies", () => {
    withTempRepo(
      {
        "apps/server/src/rpc/router.ts": "export const router = {};\n",
        "apps/server/src/domain/bad.ts":
          'import { router } from "../rpc/router.js";\nexport { router };\n',
        "apps/web/src/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
        "apps/web/src/b.ts": 'import { a } from "./a";\nexport const b = a;\n',
      },
      (root) => {
        const result = checkBoundaries(root);
        expect(result.some((v) => v.includes("outer layer"))).toBe(true);
        expect(result.some((v) => v.includes("circular dependency"))).toBe(true);
      },
    );
  });
});
