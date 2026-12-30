import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { CocoBridge } from "../src/bridge.js";
import { createChatGPTAccess } from "../src/chatgpt.js";
import { createProviderController } from "../src/providers.js";

const pair = await generateKeyPair("RS256");
const keys = [{ ...(await exportJWK(pair.publicKey)), alg: "RS256", kid: "fixture" }];
const sessions: ModelRuntime[] = [];
afterEach(async () => {
  for (const runtime of sessions.splice(0)) await runtime.dispose();
  vi.unstubAllGlobals();
});
async function fixture(onSave?: (state: string) => Promise<void>) {
  let stored: string | undefined;
  let url: URL;
  let nonce = "";
  let scope = "chatgpt.tokens.use.direct";
  let refreshCount = 0;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const endpoint = String(input);
    if (endpoint === "https://auth.openai.com/.well-known/jwks.json")
      return Response.json({ keys });
    if (endpoint === "https://auth.openai.com/api/accounts/oauth/revoke")
      return new Response(null, { status: 200 });
    if (endpoint === "https://api.openai.com/v1/models")
      return Response.json({
        models: [
          { slug: "gpt-5.4", display_name: "Personal", visibility: "list" },
          { slug: "unknown", display_name: "Unknown", visibility: "list" },
          { slug: "gpt-5", display_name: "Hidden", visibility: "hide" },
        ],
      });
    if (endpoint !== "https://auth.openai.com/api/accounts/oauth/token")
      throw new Error("Unexpected network");
    const form = new URLSearchParams(String(init?.body));
    if (form.get("grant_type") === "refresh_token") {
      refreshCount++;
      return Response.json({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 3600,
        scope,
      });
    }
    const id_token = await new SignJWT({ nonce: nonce || url.searchParams.get("nonce") })
      .setProtectedHeader({ alg: "RS256", kid: "fixture" })
      .setIssuer("https://auth.openai.com")
      .setAudience("oaiapp_fixture")
      .setSubject("demo")
      .setExpirationTime("10m")
      .sign(pair.privateKey);
    return Response.json({
      access_token: "mock-access",
      refresh_token: "mock-refresh",
      expires_in: 3600,
      scope,
      id_token,
    });
  });
  vi.stubGlobal("fetch", fetcher);
  let opened = Promise.withResolvers<URL>();
  async function start() {
    const chatgpt = createChatGPTAccess(
      stored,
      async (state) => {
        await onSave?.(state);
        stored = state;
      },
      fetcher,
    );
    const modelRuntime = await ModelRuntime.create({
      credentials: chatgpt.credentials,
      modelsPath: null,
      refreshOnCreate: false,
    });
    sessions.push(modelRuntime);
    if (chatgpt.active) await modelRuntime.refresh({ providers: ["openai"], allowNetwork: false });
    const providers = createProviderController({
      modelRuntime,
      chatgpt,
      fetch: fetcher,
      openAuthorizationUrl: (href) => {
        url = new URL(href);
        opened.resolve(url);
      },
    });
    return { providers, modelRuntime, chatgpt };
  }
  const first = await start();
  async function begin(owner = first) {
    opened = Promise.withResolvers<URL>();
    const attemptId = randomUUID();
    const pending = owner.providers.loginChatGPT(attemptId, owner.chatgpt.accounts[0]?.id);
    const auth = await opened.promise;
    const callback = new URL(auth.searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("code", "mock-code");
    callback.searchParams.set("state", auth.searchParams.get("state") ?? "");
    if (auth.searchParams.get("client_id") === "dynamic_agent_client")
      callback.searchParams.set("client_id", "oaiapp_fixture");
    function send(target = callback) {
      return new Promise<number>((resolve, reject) =>
        get(target, (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode ?? 0));
        }).on("error", reject),
      );
    }
    return { auth, pending, send, attemptId, callback };
  }
  return {
    ...first,
    begin,
    start,
    fetcher,
    read: () => stored,
    expire: () => {
      stored = stored?.replace(/"expires":\d+/, '"expires":1');
    },
    refreshes: () => refreshCount,
    badNonce: () => {
      nonce = "wrong";
    },
    denyScope: () => {
      scope = "openid";
    },
  };
}
it("uses verified sign-in, restricts the catalog, rotates once, revokes and reuses the registration", async () => {
  const f = await fixture();
  const a = await f.begin();
  expect(a.auth.searchParams.get("agent_name_hint")).toBe("Coco");
  const bad = new URL(a.callback);
  bad.searchParams.set("state", "wrong");
  expect(await a.send(bad)).toBe(400);
  expect(f.fetcher).not.toHaveBeenCalled();
  await a.send();
  const rows = await a.pending;
  const openai = rows.find((p) => p.providerId === "openai");
  expect(openai).toMatchObject({ configured: true, billing: "subscription", modelCount: 1 });
  expect(JSON.stringify(rows)).not.toMatch(/mock-access|mock-refresh|oaiapp_fixture/);
  expect(f.providers.listModels().map((m) => m.label)).toEqual(["Personal"]);
  expect(f.modelRuntime.isUsingSubscription("openai")).toBe(true);
  await expect(f.providers.setApiKey("openai", "sk-fake")).rejects.toThrow(/断开/);
  f.expire();
  const next = await f.start();
  await Promise.all([next.modelRuntime.getAuth("openai"), next.modelRuntime.getAuth("openai")]);
  expect(f.refreshes()).toBe(1);
  expect(f.read()).toContain("new-refresh");
  expect(next.providers.connectionId("openai")).toBe(openai?.connectionId);
  await next.providers.logout("openai");
  expect(f.fetcher).toHaveBeenCalledWith(
    "https://auth.openai.com/api/accounts/oauth/revoke",
    expect.objectContaining({ body: expect.any(URLSearchParams) }),
  );
  expect(
    String(f.fetcher.mock.calls.find(([url]) => String(url).endsWith("/revoke"))?.[1]?.body),
  ).toContain("token=new-refresh");
  expect(f.read()).not.toMatch(/new-refresh|new-access/);
  const again = await f.begin(next);
  expect(again.auth.searchParams.get("client_id")).toBe("oaiapp_fixture");
  expect(again.auth.searchParams.has("agent_name_hint")).toBe(false);
  expect(again.auth.searchParams.get("ext_agent_host_id")).toBe(
    a.auth.searchParams.get("ext_agent_host_id"),
  );
  next.providers.cancelLogin(again.attemptId);
  await expect(again.pending).rejects.toThrow(/取消/);
});
it("removes late credentials if cancelled during encrypted persistence", async () => {
  const writing = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const f = await fixture(async (value) => {
    if (JSON.parse(value).active) {
      writing.resolve();
      await resume.promise;
    }
  });
  const a = await f.begin();
  const cancelled = expect(a.pending).rejects.toThrow(/取消/);
  await a.send();
  await writing.promise;
  f.providers.cancelLogin(a.attemptId);
  resume.resolve();
  await cancelled;
  expect(f.read()).not.toContain("mock-refresh");
  expect(f.providers.connectionId("openai")).toBeUndefined();
});
it("never authorizes over an active developer key", async () => {
  const f = await fixture();
  await f.providers.setApiKey("openai", "sk-offline");
  await expect(f.providers.loginChatGPT(randomUUID())).rejects.toThrow(/断开/);
  expect(f.fetcher).not.toHaveBeenCalled();
  expect(f.read()).toBeUndefined();
});
it("routes a signed-in session through Pi and reports stream limits without fallback", async () => {
  const f = await fixture();
  const attempt = await f.begin();
  await attempt.send();
  await attempt.pending;
  const failure = vi.spyOn(f.providers, "recordFailure");
  const root = await mkdtemp(join(tmpdir(), "coco-chatgpt-flow-"));
  const bridge = await CocoBridge.create({
    workspaceDir: root,
    agentDir: join(root, ".pi"),
    sessionsDir: join(root, "sessions"),
    modelRuntime: f.modelRuntime,
    providers: f.providers,
    approvalTimeoutMs: 500,
  });
  try {
    const connectionId = f.providers.connectionId("openai");
    if (!connectionId) throw new Error("missing ChatGPT connection");
    const model = await bridge.selectModel({
      sessionId: bridge.getSnapshot().sessionId,
      provider: "openai",
      modelId: "gpt-5.4",
      connectionId,
    });
    expect(() => bridge.setTitleModel(model)).toThrow();
    const transport = vi.fn<typeof fetch>(async () => {
      const data = {
        type: "response.failed",
        response: {
          id: "failed",
          status: "failed",
          error: { code: "subscription_sharing_usage_limit_exceeded", message: "private message" },
        },
      };
      return new Response(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    });
    const stream = f.modelRuntime.streamSimple.bind(f.modelRuntime);
    vi.spyOn(f.modelRuntime, "streamSimple").mockImplementation((m, c, options) =>
      stream(m, c, { ...options, fetch: transport, maxRetries: 0 }),
    );
    await bridge.send({
      text: "hello",
      mode: "auto",
      capabilities: { genui: "none" },
      expectedModel: model,
    });
    await vi.waitFor(() => expect(bridge.getSnapshot().lastTurnFailure).toBeTruthy());
    expect(transport).toHaveBeenCalledTimes(1);
    const [target, init] = transport.mock.calls[0];
    expect(String(target)).toBe("https://api.openai.com/v1/responses");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer mock-access");
    const body = JSON.parse(String(init?.body));
    expect(body.input.some((i: { type: string }) => i.type === "additional_tools")).toBe(true);
    expect(body.tools).toBeUndefined();
    expect(failure.mock.calls[0]?.[2]).toContain("subscription_sharing_usage_limit_exceeded");
    expect(bridge.getSnapshot().lastTurnFailure?.message).toMatch(/ChatGPT.*额度/);
    expect(JSON.stringify(bridge.getSnapshot())).not.toMatch(/mock-access|private message/);
  } finally {
    await bridge.dispose();
    await rm(root, { force: true, recursive: true });
  }
});
it.each(["badNonce", "denyScope"] as const)(
  "rejects %s before saving a session",
  async (scenario) => {
    const f = await fixture();
    f[scenario]();
    const a = await f.begin();
    const denied = expect(a.pending).rejects.toThrow();
    await a.send();
    await denied;
    expect(f.read()).not.toContain("mock-access");
    expect(f.providers.connectionId("openai")).toBeUndefined();
  },
);
