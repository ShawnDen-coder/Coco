import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findFreePort,
  normalizeServerUrl,
  resolveRemoteServerUrl,
  resolveServerLaunchSpec,
  waitForServerHealth,
} from "../electron/server-manager.js";

describe("electron server-manager", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("normalizes valid http and https server URLs", () => {
    expect(normalizeServerUrl("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000");
    expect(normalizeServerUrl(" https://coco.example.com/app/// ")).toBe(
      "https://coco.example.com/app",
    );
  });

  it("rejects empty or non-http server URLs", () => {
    expect(() => normalizeServerUrl("   ")).toThrow(/empty/i);
    expect(() => normalizeServerUrl("file:///tmp/app")).toThrow(/protocol/i);
    expect(() => normalizeServerUrl("not a url")).toThrow(/invalid/i);
  });

  it("reads COCO_SERVER_URL when provided", () => {
    expect(resolveRemoteServerUrl({})).toBeNull();
    expect(resolveRemoteServerUrl({ COCO_SERVER_URL: "  " })).toBeNull();
    expect(resolveRemoteServerUrl({ COCO_SERVER_URL: "http://127.0.0.1:4100/" })).toBe(
      "http://127.0.0.1:4100",
    );
  });

  it("allocates a free loopback port", async () => {
    const port = await findFreePort("127.0.0.1");
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65_536);
  });

  it("waits until /healthz returns 200", async () => {
    let healthy = false;
    const server = createServer((req, res) => {
      if (req.url === "/healthz" && healthy) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(503);
      res.end("starting");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Expected TCP address");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const timer = setTimeout(() => {
      healthy = true;
    }, 120);

    try {
      await waitForServerHealth(baseUrl, { timeoutMs: 2_000, intervalMs: 40 });
    } finally {
      clearTimeout(timer);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("rejects waitForServerHealth when aborted", async () => {
    const port = await findFreePort("127.0.0.1");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("child exited")), 60);
    try {
      await expect(
        waitForServerHealth(`http://127.0.0.1:${port}`, {
          timeoutMs: 2_000,
          intervalMs: 40,
          signal: controller.signal,
        }),
      ).rejects.toThrow("child exited");
    } finally {
      clearTimeout(timer);
    }
  });

  it("prefers built dist/index.js over src/index.ts", () => {
    const root = mkdtempSync(join(tmpdir(), "coco-electron-spec-"));
    tempDirs.push(root);
    mkdirSync(join(root, "dist"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "dist", "index.js"), "export {};\n");
    writeFileSync(join(root, "src", "index.ts"), "export {};\n");

    const spec = resolveServerLaunchSpec({ serverDir: root, nodeBin: "custom-node" });
    expect(spec.command).toBe("custom-node");
    expect(spec.args).toEqual([join(root, "dist", "index.js")]);
  });

  it("falls back to tsx when dist/index.js is missing", () => {
    const root = mkdtempSync(join(tmpdir(), "coco-electron-spec-"));
    tempDirs.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "index.ts"), "export {};\n");

    const spec = resolveServerLaunchSpec({ serverDir: root });
    expect(spec.command).toBe("node");
    expect(spec.args).toEqual(["--import", "tsx", join(root, "src", "index.ts")]);
  });
});
