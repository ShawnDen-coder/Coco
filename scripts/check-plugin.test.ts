import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPluginDirectory } from "./check-plugin.mjs";

function makeTempPlugin(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "coco-plugin-check-"));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, "utf8");
  }
  return dir;
}

describe("checkPluginDirectory", () => {
  it("accepts a valid plugin package", () => {
    const dir = makeTempPlugin({
      "plugin.json": JSON.stringify({
        name: "acme.tasks",
        version: "0.2.0",
        title: "Acme Tasks",
        description: "Manage Acme tasks",
        capabilities: {
          contract: "./contract.ts",
          server: "./server.ts",
          web: "./web.tsx",
        },
        permissions: { outboundUrls: ["https://api.example.com/"] },
      }),
      "package.json": JSON.stringify({
        name: "@acme/coco-plugin-tasks",
        version: "0.2.0",
        type: "module",
        exports: { "./contract": "./contract.ts" },
        peerDependencies: { react: "^19.0.0" },
      }),
      "contract.ts": "export const id = 'acme.tasks';\n",
      "server.ts": "export default {};\n",
      "web.tsx": "export default {};\n",
    });
    try {
      expect(checkPluginDirectory(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports reserved names, version mismatch, host deps, traversal, and private exports", () => {
    const dir = makeTempPlugin({
      "plugin.json": JSON.stringify({
        name: "coco.hijack",
        version: "1.0.0",
        title: "Bad",
        description: "Bad plugin",
        script: "evil()",
        capabilities: {
          server: "../outside.ts",
        },
      }),
      "package.json": JSON.stringify({
        name: "@acme/bad",
        version: "0.9.0",
        type: "commonjs",
        dependencies: { react: "^19.0.0" },
        exports: { "./internal/secret": "./internal/secret.ts" },
      }),
    });
    try {
      const findings = checkPluginDirectory(dir);
      expect(findings.some((f) => f.includes('disallowed key "script"'))).toBe(true);
      expect(findings.some((f) => f.includes("reserved prefix"))).toBe(true);
      expect(findings.some((f) => f.includes("escapes plugin directory"))).toBe(true);
      expect(findings.some((f) => f.includes('"type": "module"'))).toBe(true);
      expect(findings.some((f) => f.includes("does not match"))).toBe(true);
      expect(findings.some((f) => f.includes("peerDependencies"))).toBe(true);
      expect(findings.some((f) => f.includes("private/internal path"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
