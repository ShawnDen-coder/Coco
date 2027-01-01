import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CocoBridge } from "../src/bridge.js";
import {
  GATEWAY_PRESETS,
  type GatewayConnectionConfig,
  isGatewayProviderId,
  normalizeGatewayUrl,
  parseManualModelList,
  resolveGatewayEndpoints,
} from "../src/gateway-presets.js";
import { createProviderController } from "../src/providers.js";

describe("gateway presets and URL validation", () => {
  it("defines declarative presets for magpie, cc-switch, and custom", () => {
    expect(GATEWAY_PRESETS.map((p) => p.presetId)).toEqual(["magpie", "cc-switch", "custom"]);
    expect(isGatewayProviderId("gw-11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isGatewayProviderId("gw-../escape")).toBe(false);
    expect(isGatewayProviderId("deepseek")).toBe(false);
  });

  it("enforces HTTPS for non-loopback hosts unless explicitly opted in", () => {
    expect(normalizeGatewayUrl("http://127.0.0.1:3425/v1/")).toBe("http://127.0.0.1:3425/v1");
    expect(normalizeGatewayUrl("http://localhost:15721")).toBe("http://localhost:15721");
    expect(normalizeGatewayUrl("https://gateway.example.com/v1")).toBe(
      "https://gateway.example.com/v1",
    );
    expect(() => normalizeGatewayUrl("http://192.168.1.10:3425/v1")).toThrow(/HTTPS/);
    expect(normalizeGatewayUrl("http://192.168.1.10:3425/v1", { allowInsecureHttp: true })).toBe(
      "http://192.168.1.10:3425/v1",
    );
    expect(() => normalizeGatewayUrl("http://user:pass@127.0.0.1:3425/v1")).toThrow(/密码/);
    expect(() => normalizeGatewayUrl("file:///etc/passwd")).toThrow(/http/);
    expect(() => normalizeGatewayUrl("http://127.0.0.1:3425/v1?foo=bar")).toThrow(/查询参数/);
  });

  it("resolves Anthropic baseUrl without double /v1 segments", () => {
    expect(
      resolveGatewayEndpoints({
        baseUrl: "http://127.0.0.1:15721/v1/",
        protocol: "anthropic-messages",
      }),
    ).toEqual({
      normalizedBaseUrl: "http://127.0.0.1:15721/v1",
      runtimeBaseUrl: "http://127.0.0.1:15721",
      probeModelsUrl: "http://127.0.0.1:15721/v1/models",
    });
    expect(
      resolveGatewayEndpoints({
        baseUrl: "http://127.0.0.1:3425/v1",
        protocol: "openai-completions",
      }),
    ).toEqual({
      normalizedBaseUrl: "http://127.0.0.1:3425/v1",
      runtimeBaseUrl: "http://127.0.0.1:3425/v1",
      probeModelsUrl: "http://127.0.0.1:3425/v1/models",
    });
  });

  it("parses and deduplicates manual model lists", () => {
    expect(parseManualModelList("openai/gpt-5, anthropic/claude\nopenai/gpt-5\n  ")).toEqual([
      { id: "openai/gpt-5", source: "manual" },
      { id: "anthropic/claude", source: "manual" },
    ]);
  });
});

describe("gateway provider controller lifecycle", () => {
  let root: string;
  let authPath: string;
  let runtime: ModelRuntime;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "coco-gateways-"));
    authPath = join(root, "auth.json");
    runtime = await ModelRuntime.create({
      authPath,
      modelsPath: null,
      refreshOnCreate: false,
    });
  });

  afterEach(async () => {
    await runtime.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  it("saves multiple gateways, probes with protocol-specific headers, keeps connectionId on rename, and rotates on endpoint change", async () => {
    const saved = new Map<string, { key: string | null; connectionId: string }>();
    const seenHeaders: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      seenHeaders.push({ url, headers: init?.headers });
      if (url.includes(":3425")) {
        return Response.json({
          data: [
            { id: "openai/gpt-5.4", display_name: "GPT 5.4 (Magpie)" },
            { id: "anthropic/claude-sonnet-4" },
          ],
        });
      }
      if (url.includes(":15721")) {
        return Response.json({ data: [{ id: "claude-sonnet-4-20250514" }] });
      }
      return Response.json({ error: { message: "secret-upstream" } }, { status: 401 });
    };

    const controller = createProviderController({
      modelRuntime: runtime,
      fetch: fetcher,
      saveKey: async (id, key, connId) => {
        saved.set(id, { key, connectionId: connId });
      },
    });

    const probed = await controller.probeGateway({
      presetId: "magpie",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
    });
    expect(probed).toEqual({
      ok: true,
      modelCount: 2,
      sampleModels: ["openai/gpt-5.4", "anthropic/claude-sonnet-4"],
      probeModelsUrl: "http://127.0.0.1:3425/v1/models",
    });
    expect(seenHeaders.at(-1)?.headers).toMatchObject({ Authorization: "Bearer magpie-coco" });

    await controller.saveGateway({
      presetId: "magpie",
      name: "Magpie Local",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
      verify: true,
    });
    await controller.saveGateway({
      presetId: "cc-switch",
      name: "CC Switch Local",
      baseUrl: "http://127.0.0.1:15721",
      protocol: "anthropic-messages",
      apiKey: "cc-secret",
      verify: true,
    });
    expect(seenHeaders.at(-1)?.headers).toMatchObject({
      "x-api-key": "cc-secret",
      "anthropic-version": "2023-06-01",
    });

    const list = await controller.list();
    const magpie = list.find((p) => p.name === "Magpie Local");
    const ccSwitch = list.find((p) => p.name === "CC Switch Local");
    expect(magpie).toMatchObject({ kind: "gateway", billing: "gateway", modelCount: 2 });
    expect(ccSwitch).toMatchObject({
      kind: "gateway",
      billing: "gateway",
      hasApiKey: true,
      modelCount: 1,
    });
    expect(JSON.stringify(list)).not.toContain("cc-secret");

    // Auth is never persisted to Pi's plaintext auth.json.
    expect(Object.keys(JSON.parse(readFileSync(authPath, "utf8")))).toEqual([]);

    // Rename only: connectionId must remain unchanged.
    const renamed = await controller.saveGateway({
      providerId: magpie?.providerId,
      presetId: "magpie",
      name: "Magpie Renamed",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
      verify: false,
    });
    expect(renamed.find((p) => p.providerId === magpie?.providerId)?.connectionId).toBe(
      magpie?.connectionId,
    );

    // Endpoint change: connectionId must rotate.
    const rotated = await controller.saveGateway({
      providerId: magpie?.providerId,
      presetId: "magpie",
      name: "Magpie Renamed",
      baseUrl: "http://127.0.0.1:3426/v1",
      protocol: "openai-completions",
      verify: false,
    });
    expect(rotated.find((p) => p.providerId === magpie?.providerId)?.connectionId).not.toBe(
      magpie?.connectionId,
    );

    // Unauthorized error classification never forwards upstream response body.
    const message = controller.recordFailure(
      {
        provider: ccSwitch?.providerId ?? "",
        modelId: "claude-sonnet-4-20250514",
        connectionId: ccSwitch?.connectionId,
      },
      401,
      "secret-upstream",
    );
    expect(message).toMatch(/鉴权失败/);
    expect(message).not.toContain("secret-upstream");

    // Logout removes the gateway and deletes its encrypted blob.
    const afterLogout = await controller.logout(ccSwitch?.providerId ?? "");
    expect(afterLogout.find((p) => p.providerId === ccSwitch?.providerId)).toBeUndefined();
    expect(saved.get(ccSwitch?.providerId ?? "")?.key).toBeNull();
    expect(runtime.getProvider(ccSwitch?.providerId ?? "")).toBeUndefined();
  });

  it("restores saved gateways on startup, rejects gateways as title model, and keeps cached models when offline", async () => {
    const gwId = "gw-22222222-2222-4222-8222-222222222222";
    const stored: GatewayConnectionConfig = {
      providerId: gwId,
      presetId: "magpie",
      name: "Offline Magpie",
      baseUrl: "http://127.0.0.1:3425/v1",
      protocol: "openai-completions",
      cachedModels: [{ id: "openai/gpt-5.4", source: "reported" }],
      cachedAt: 1000,
      connectionId: "conn-offline",
    };
    const controller = createProviderController({
      modelRuntime: runtime,
      gatewayConnections: [stored],
      fetch: async () => {
        const err = new TypeError("fetch failed") as TypeError & { cause?: { code: string } };
        err.cause = { code: "ECONNREFUSED" };
        throw err;
      },
    });
    await controller.initGateways();
    const models = controller.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      provider: gwId,
      providerName: "Offline Magpie",
      modelId: "openai/gpt-5.4",
      billing: "gateway",
      connectionId: "conn-offline",
    });

    const refreshed = await controller.refresh(gwId);
    expect(refreshed.find((p) => p.providerId === gwId)).toMatchObject({
      modelCount: 1,
      modelError: expect.stringMatching(/确认服务已启动/),
    });

    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, "sessions"),
      modelRuntime: runtime,
      providers: controller,
      approvalTimeoutMs: 500,
    });
    try {
      expect(() =>
        bridge.setTitleModel({
          provider: gwId,
          modelId: "openai/gpt-5.4",
          connectionId: "conn-offline",
        }),
      ).toThrow(/外部网关/);
    } finally {
      await bridge.dispose();
    }
  });
});
