import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopRuntime } from "../main/runtime-manager";

type ProtocolHandler = (request: Request) => Promise<Response>;

const mockState = vi.hoisted(() => ({
  handler: undefined as ProtocolHandler | undefined,
  registerSchemesAsPrivileged: vi.fn(),
  handle: vi.fn((_scheme: string, fn: ProtocolHandler) => {
    mockState.handler = fn;
  }),
  fetch: vi.fn(async (url: string) => {
    const filePath = fileURLToPath(url);
    const { readFileSync } = await import("node:fs");
    try {
      return new Response(readFileSync(filePath), { status: 200 });
    } catch {
      return new Response(null, { status: 404 });
    }
  }),
}));

vi.mock("electron", () => ({
  protocol: {
    registerSchemesAsPrivileged: mockState.registerSchemesAsPrivileged,
    handle: mockState.handle,
  },
  net: {
    fetch: mockState.fetch,
  },
}));

import { registerDesktopProtocol } from "../main/protocol";

function makeRuntime(assetImpl: DesktopRuntime["asset"]): DesktopRuntime {
  return {
    stop: async () => {},
    allowPlugin: () => {},
    connect: () => {},
    asset: assetImpl,
  };
}

describe("registerDesktopProtocol", () => {
  const tempDirs: string[] = [];

  const createRoot = () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-protocol-"));
    tempDirs.push(dir);
    return dir;
  };

  beforeEach(() => {
    mockState.handler = undefined;
    mockState.handle.mockClear();
    mockState.fetch.mockClear();
  });

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves renderer assets with strict security headers and JS MIME type", async () => {
    const root = createRoot();
    mkdirSync(join(root, "assets"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<!doctype html><h1>Coco</h1>", "utf8");
    writeFileSync(join(root, "assets", "app.js"), "export const ok = true;\n", "utf8");

    registerDesktopProtocol(
      root,
      makeRuntime(async () => null),
      "http://127.0.0.1:5173",
    );
    expect(mockState.handle).toHaveBeenCalledWith("coco", expect.any(Function));
    const handler = mockState.handler as ProtocolHandler;

    const htmlRes = await handler(new Request("coco://app/index.html"));
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect(htmlRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(htmlRes.headers.get("Cache-Control")).toBe("no-store");
    expect(htmlRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const jsRes = await handler(new Request("coco://app/assets/app.js"));
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(jsRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("serves verified plugin assets and restricts dev CORS to plugin responses", async () => {
    const root = createRoot();
    const pluginFile = join(root, "web.js");
    writeFileSync(pluginFile, "export default { name: 'demo' };", "utf8");
    const checksum = "a".repeat(64);
    const asset = vi.fn(async (name: string, hash: string, relPath: string) =>
      name === "demo.plugin" && hash === checksum && relPath === "web.js" ? pluginFile : null,
    );

    registerDesktopProtocol(root, makeRuntime(asset), "http://127.0.0.1:5173");
    const handler = mockState.handler as ProtocolHandler;

    const ok = await handler(new Request(`coco://app/plugins/demo.plugin/${checksum}/web.js`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("http://127.0.0.1:5173");
    expect(asset).toHaveBeenCalledWith("demo.plugin", checksum, "web.js");

    const badChecksum = await handler(
      new Request(`coco://app/plugins/demo.plugin/${"b".repeat(64)}/web.js`),
    );
    expect(badChecksum.status).toBe(404);
  });

  it("rejects unsafe methods, hosts, credentials, traversal, dotfiles, and disallowed extensions", async () => {
    const root = createRoot();
    const serverFile = join(root, "server.ts");
    writeFileSync(serverFile, "secret", "utf8");
    const checksum = "c".repeat(64);
    const runtime = makeRuntime(async (_name, _hash, path) =>
      path === "server.ts" ? serverFile : null,
    );

    registerDesktopProtocol(root, runtime);
    const handler = mockState.handler as ProtocolHandler;

    const urls: Request[] = [
      new Request("coco://app/index.html", { method: "POST" }),
      new Request("coco://evil/index.html"),
      { method: "GET", url: "coco://user:pass@app/index.html" } as Request,
      new Request("coco://app/.env"),
      new Request("coco://app/%2e%2e/secret.txt"),
      new Request("coco://app/a%5Cb.js"),
      new Request("coco://app/a%00.js"),
      new Request(`coco://app/plugins/../${checksum}/web.js`),
      new Request("coco://app/plugins/demo/not-a-checksum/web.js"),
      new Request(`coco://app/plugins/demo/${checksum}/server.ts`),
      new Request("coco://app/missing.html"),
    ];

    for (const req of urls) {
      const res = await handler(req);
      expect(res.status, `Expected 404 for ${req.method} ${req.url}`).toBe(404);
    }
  });
});
