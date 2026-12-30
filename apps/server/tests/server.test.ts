import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CocoBridge } from "../src/bridge.js";
import type { ProviderController } from "../src/providers.js";
import { createHttpApp } from "../src/server.js";

function createFakeProviders(): ProviderController {
  return {
    list: async () => [
      {
        providerId: "deepseek",
        name: "DeepSeek",
        configured: false,
        modelCount: 2,
      },
    ],
    setApiKey: async () => [
      {
        providerId: "deepseek",
        name: "DeepSeek",
        configured: true,
        modelCount: 2,
      },
    ],
    logout: async () => [
      {
        providerId: "deepseek",
        name: "DeepSeek",
        configured: false,
        modelCount: 2,
      },
    ],
    dispose: () => {},
  };
}

function createFakeBridge(): CocoBridge {
  return {
    getStatus: () => "idle",
    getSnapshotOrLoad: async () => ({
      sessionId: "sess-1",
      status: "idle",
      messages: [],
      activeTurnText: "",
      activeTurnThinking: "",
      activeTools: [],
      pendingApprovals: [],
      activeModel: { provider: "deepseek", modelId: "deepseek-flash" },
      lastSeq: 0,
    }),
    send: async () => ({ accepted: true, dispatch: "started" as const }),
    submitAction: async () => ({ ok: true, dispatch: "resolved" as const }),
    stop: async () => {},
    reset: async () => ({ sessionId: "sess-2" }),
    listModels: () => [
      {
        provider: "deepseek",
        modelId: "deepseek-flash",
        label: "DeepSeek Flash",
        configured: true,
        supportsThinking: true,
      },
    ],
    selectModel: async ({ provider, modelId }) => ({ provider, modelId }),
    async *subscribe() {},
    dispose: async () => {},
  } as unknown as CocoBridge;
}

describe("createHttpApp", () => {
  it("enforces Bearer and Cookie auth and sets HttpOnly cookie on login", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-http-"));
    try {
      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: "secret-token",
        inboxDir: dir,
        webDistDir: join(dir, "missing-dist"),
      });

      const health = await app.request("/healthz");
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true, status: "idle" });

      const unauth = await app.request("/api/rpc/chat/getSnapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(unauth.status).toBe(401);

      const bearer = await app.request("/api/rpc/chat/getSnapshot", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-token",
        },
        body: JSON.stringify({ json: {} }),
      });
      expect(bearer.status).toBe(200);

      const login = await app.request("/api/rpc/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { token: "secret-token" } }),
      });
      expect(login.status).toBe(200);
      const setCookie = login.headers.getSetCookie();
      expect(setCookie.some((c) => c.startsWith("coco_token=") && c.includes("HttpOnly"))).toBe(
        true,
      );

      const cookiePair = setCookie[0]?.split(";")[0] ?? "";
      const withCookie = await app.request("/api/rpc/model/list", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookiePair,
        },
        body: JSON.stringify({ json: {} }),
      });
      expect(withCookie.status).toBe(200);

      const logout = await app.request("/api/rpc/auth/logout", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookiePair },
        body: JSON.stringify({ json: {} }),
      });
      expect(logout.status).toBe(200);
      expect(logout.headers.getSetCookie().join(";")).toMatch(/Max-Age=0/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks sibling-prefix path traversal and rejects oversized upload content-length", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-sec-"));
    try {
      const distDir = join(dir, "dist");
      const siblingDir = join(dir, "dist-secret");
      mkdirSync(distDir, { recursive: true });
      mkdirSync(siblingDir, { recursive: true });
      writeFileSync(join(distDir, "index.html"), "<html>ok</html>", "utf8");
      writeFileSync(join(siblingDir, "leak.txt"), "TOP-SECRET", "utf8");

      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: "secret-token",
        inboxDir: dir,
        webDistDir: distDir,
      });

      const traversal = await app.request("/..%2fdist-secret%2fleak.txt");
      const body = await traversal.text();
      expect(body).not.toContain("TOP-SECRET");

      const bigUpload = await app.request("/api/upload", {
        method: "POST",
        headers: {
          authorization: "Bearer secret-token",
          "content-length": String(30 * 1024 * 1024),
        },
        body: "",
      });
      expect(bigUpload.status).toBe(413);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles invalid login, provider auth gate, and /api/upload happy path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-upload-"));
    try {
      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: "secret-token",
        inboxDir: dir,
        webDistDir: join(dir, "missing-dist"),
      });

      const badLogin = await app.request("/api/rpc/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { token: "wrong" } }),
      });
      expect(badLogin.status).toBe(401);

      const unauthProviders = await app.request("/api/rpc/provider/list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(unauthProviders.status).toBe(401);

      const unauthUpload = await app.request("/api/upload", { method: "POST" });
      expect(unauthUpload.status).toBe(401);

      const form = new FormData();
      form.append("file", new File(["hello coco"], "note\r\n.txt", { type: "text/plain" }));
      const uploaded = await app.request("/api/upload", {
        method: "POST",
        headers: { authorization: "Bearer secret-token" },
        body: form,
      });
      expect(uploaded.status).toBe(200);
      const data = (await uploaded.json()) as {
        attachmentId: string;
        name: string;
        path: string;
        size: number;
      };
      expect(data.name).toBe("note .txt");
      expect(data.size).toBe(10);
      expect(existsSync(data.path)).toBe(true);
      expect(readFileSync(data.path, "utf8")).toBe("hello coco");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips auth when accessToken is null (development mode)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-dev-noauth-"));
    try {
      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: null,
        inboxDir: dir,
        webDistDir: join(dir, "missing-dist"),
      });

      const status = await app.request("/api/rpc/auth/status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(status.status).toBe(200);
      expect((await status.json()).json).toEqual({
        authenticated: true,
        authRequired: false,
        authMode: "local",
        principal: {
          actorId: "local-user",
          displayName: "Local Operator",
          roles: ["admin"],
          authMode: "local",
        },
      });

      const snap = await app.request("/api/rpc/chat/getSnapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(snap.status).toBe(200);

      const logout = await app.request("/api/rpc/auth/logout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(logout.status).toBe(200);
      expect((await logout.json()).json).toEqual({ authenticated: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports team_trusted_header auth mode and rejects mutations while draining", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-team-drain-"));
    try {
      const { createTrustedHeaderAuthPort } = await import("../src/domain/auth.js");
      let draining = false;
      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: null,
        authPort: createTrustedHeaderAuthPort({
          userHeader: "x-auth-user",
          nameHeader: "x-auth-name",
          rolesHeader: "x-auth-roles",
        }),
        isDraining: () => draining,
        inboxDir: dir,
        webDistDir: join(dir, "missing-dist"),
      });

      const unauth = await app.request("/api/rpc/chat/getSnapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
      expect(unauth.status).toBe(401);

      const okStatus = await app.request("/api/rpc/auth/status", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-auth-user": "alice",
          "x-auth-roles": "operator",
        },
        body: JSON.stringify({ json: {} }),
      });
      expect(okStatus.status).toBe(200);
      expect((await okStatus.json()).json).toMatchObject({
        authenticated: true,
        authMode: "team",
        principal: { actorId: "alice", roles: ["operator"], authMode: "team" },
      });

      const tokenLogin = await app.request("/api/rpc/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { token: "anything" } }),
      });
      expect(tokenLogin.status).toBe(400);

      draining = true;
      const health = await app.request("/healthz");
      expect(health.status).toBe(503);
      const sendDrain = await app.request("/api/rpc/chat/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-auth-user": "alice",
          "x-auth-roles": "operator",
        },
        body: JSON.stringify({ json: { text: "hi" } }),
      });
      expect(sendDrain.status).toBe(503);
      const uploadDrain = await app.request("/api/upload", {
        method: "POST",
        headers: { "x-auth-user": "alice" },
      });
      expect(uploadDrain.status).toBe(503);
      // Read-only snapshot remains readable during drain.
      const readDrain = await app.request("/api/rpc/chat/getSnapshot", {
        method: "POST",
        headers: { "content-type": "application/json", "x-auth-user": "alice" },
        body: JSON.stringify({ json: {} }),
      });
      expect(readDrain.status).toBe(200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects streaming uploads exceeding 20MB even without content-length and leaves no partial file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-stream-upload-"));
    try {
      const { readdirSync } = await import("node:fs");
      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: "secret-token",
        inboxDir: dir,
        webDistDir: join(dir, "missing-dist"),
      });

      const oversized = new Uint8Array(20 * 1024 * 1024 + 1024);
      const form = new FormData();
      form.append("file", new File([oversized], "big.bin", { type: "application/octet-stream" }));
      const res = await app.request("/api/upload", {
        method: "POST",
        headers: { authorization: "Bearer secret-token" },
        body: form,
      });
      expect(res.status).toBe(413);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns 400 for malformed plugin asset encoding, 404 for missing static assets, and security headers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-static-sec-"));
    try {
      const distDir = join(dir, "dist");
      mkdirSync(distDir, { recursive: true });
      writeFileSync(join(distDir, "index.html"), "<html>ok</html>", "utf8");

      const app = createHttpApp({
        bridge: createFakeBridge(),
        providers: createFakeProviders(),
        accessToken: "secret-token",
        inboxDir: dir,
        webDistDir: distDir,
      });

      const badPlugin = await app.request("/api/plugins/%E0%A4%A/web.js", {
        headers: { authorization: "Bearer secret-token" },
      });
      expect(badPlugin.status).toBe(400);

      const missingAsset = await app.request("/assets/missing-chunk.js");
      expect(missingAsset.status).toBe(404);
      expect(missingAsset.headers.get("x-content-type-options")).toBe("nosniff");
      expect(missingAsset.headers.get("x-frame-options")).toBe("DENY");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
