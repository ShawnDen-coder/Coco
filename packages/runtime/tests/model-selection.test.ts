import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSlot } from "../src/bridge/types.js";
import { CocoBridge } from "../src/bridge.js";
import { createProviderController } from "../src/providers.js";

describe("explicit model selection", () => {
  let root: string;
  let bridge: CocoBridge;
  let runtime: ModelRuntime;
  let providers: ReturnType<typeof createProviderController>;
  const request = { text: "hello", mode: "auto", capabilities: { genui: "none" } } as const;
  function current() {
    const id = bridge.getSnapshot().sessionId;
    const slot = (bridge as unknown as { slots: Map<string, SessionSlot> }).slots.get(id);
    if (!slot) throw Error("missing session");
    return slot;
  }
  async function start() {
    runtime = await ModelRuntime.create({
      authPath: join(root, "auth.json"),
      modelsPath: null,
      refreshOnCreate: false,
    });
    await runtime.setRuntimeApiKey("deepseek", "test-only");
    providers = createProviderController({
      modelRuntime: runtime,
      initialConnectionIds: new Map([["deepseek", "original"]]),
      isInUse: (id) => bridge?.isProviderInUse(id) ?? false,
    });
    bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, "sessions"),
      modelRuntime: runtime,
      providers,
      approvalTimeoutMs: 500,
    });
  }
  function selection() {
    const m = bridge.listModels()[0];
    return {
      sessionId: bridge.getSnapshot().sessionId,
      provider: m.provider,
      modelId: m.modelId,
      connectionId: m.connectionId,
    };
  }
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "coco-selection-"));
    await start();
  });
  afterEach(async () => {
    await bridge.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  it("never dispatches Pi's implicit fallback or inherits the last chat", async () => {
    const prompt = vi.spyOn(current().session, "prompt").mockResolvedValue();
    expect(bridge.getSnapshot().activeModel).toBeNull();
    await expect(bridge.send(request)).rejects.toThrow(/选择模型/);
    expect(prompt).not.toHaveBeenCalled();
    const first = await bridge.selectModel(selection());
    expect(first.connectionId).toBe("original");
    await bridge.createSession();
    expect(bridge.getSnapshot().activeModel).toBeNull();
  });

  it("applies only an explicitly saved default to new chats, across restarts", async () => {
    const first = await bridge.selectModel({ ...selection(), thinkingLevel: "max" });
    bridge.setDefaultModel(first);
    await bridge.createSession();
    expect(bridge.getSnapshot().activeModel).toMatchObject({ ...first, thinkingLevel: "max" });
    await bridge.dispose();
    await start();
    await bridge.createSession();
    expect(bridge.getSnapshot().activeModel).toMatchObject(first);
    bridge.setDefaultModel(null);
    await bridge.createSession();
    expect(bridge.getSnapshot().activeModel).toBeNull();
  });

  it("requires reselection after key replacement and rejects stale selections", async () => {
    const before = selection();
    const active = await bridge.selectModel(before);
    bridge.setDefaultModel(active);
    await providers.setApiKey("deepseek", "replacement");
    expect(bridge.getSnapshot().activeModel).toMatchObject(active);
    const prompt = vi.spyOn(current().session, "prompt").mockResolvedValue();
    await expect(bridge.send(request)).rejects.toThrow(/连接/);
    await expect(bridge.selectModel(before)).rejects.toThrow(/连接/);
    await expect(bridge.selectModel(selection())).rejects.toThrow(/确认/);
    expect(prompt).not.toHaveBeenCalled();
    await bridge.selectModel({ ...selection(), confirmConnectionChange: true });
    await bridge.createSession();
    expect(bridge.getSnapshot().activeModel?.connectionId).not.toBe(selection().connectionId);
  });

  it("publishes only the final credential-bound model when Pi also changes thinking", async () => {
    const slot = current();
    const events: unknown[] = [];
    const delivered = Promise.withResolvers<void>();
    const controller = new AbortController();
    const listener = (async () => {
      for await (const event of bridge.subscribe(
        bridge.getSnapshot().lastSeq,
        controller.signal,
        slot.sessionId,
      )) {
        if (event.type === "model_changed") events.push(event);
        if (event.type === "session_updated" && event.session.model?.connectionId)
          delivered.resolve();
      }
    })();
    const active = await bridge.selectModel({ ...selection(), thinkingLevel: "max" });
    await delivered.promise;
    controller.abort();
    await listener;
    expect(events).toEqual([expect.objectContaining(active)]);
  });
  it.each([
    [401, /密钥无效/],
    [402, /余额不足/],
    [429, /频繁/],
  ] as const)(
    "handles Pi HTTP %i without exposing the upstream response body",
    async (status, reason) => {
      const model = await bridge.selectModel(selection());
      const transport = vi.fn(async () =>
        Response.json({ error: { message: "private-details" } }, { status }),
      );
      const stream = runtime.streamSimple.bind(runtime);
      vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, options) =>
        stream(m, c, { ...options, fetch: transport, maxRetries: 0 }),
      );
      const settled = Promise.withResolvers<void>();
      const slot = current();
      slot.session.setAutoRetryEnabled(false);
      const unsubscribe = slot.session.subscribe((event) => {
        if (event.type === "agent_settled") settled.resolve();
      });
      try {
        await bridge.send({ ...request, expectedModel: model });
        await settled.promise;
        expect(transport).toHaveBeenCalledTimes(1);
        expect(bridge.getSnapshot().lastTurnFailure?.message).toMatch(reason);
        expect(JSON.stringify(bridge.getSnapshot())).not.toContain("private-details");
        if (status === 429) expect(bridge.listModels()[0].unavailableReason).toBeUndefined();
        else await expect(bridge.send(request)).rejects.toThrow(reason);
      } finally {
        unsubscribe();
      }
    },
  );
  it.each([
    ["deepseek-v4-pro", ["off", "high", "max"]],
    ["deepseek-flash", ["off", "low", "high", "max"]],
  ] as const)(
    "sends every supported %s level through Pi without changing the model",
    async (modelId, levels) => {
      const model = bridge.listModels().find((m) => m.modelId === modelId);
      expect(model?.thinkingLevels).toEqual(levels);
      const session = current().session;
      const setModel = vi.spyOn(session, "setModel");
      session.setAutoRetryEnabled(false);
      const stream = runtime.streamSimple.bind(runtime);
      const bodies: Array<{ thinking: unknown; reasoning_effort?: string }> = [];
      vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, options) =>
        stream(m, c, {
          ...options,
          maxRetries: 0,
          fetch: async (_, init) => {
            bodies.push(JSON.parse(String(init?.body)));
            return new Response(
              'data: {"id":"sample","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              { headers: { "content-type": "text/event-stream" } },
            );
          },
        }),
      );
      for (const thinkingLevel of levels) {
        const selected = await bridge.selectModel({ ...selection(), modelId, thinkingLevel });
        expect(selected.thinkingLevel).toBe(thinkingLevel);
        const settled = Promise.withResolvers<void>();
        const unsubscribe = session.subscribe((e) => {
          if (e.type === "agent_settled") settled.resolve();
        });
        try {
          await bridge.send({ ...request, expectedModel: selected });
          await settled.promise;
          expect(bridge.getSnapshot().lastTurnFailure).toBeFalsy();
          expect(bodies.at(-1)?.thinking).toEqual({
            type: thinkingLevel === "off" ? "disabled" : "enabled",
          });
          expect(bodies.at(-1)?.reasoning_effort).toBe(
            thinkingLevel === "off" ? undefined : thinkingLevel,
          );
        } finally {
          unsubscribe();
        }
      }
      expect(bodies).toHaveLength(levels.length);
      expect(setModel).toHaveBeenCalledTimes(1);
    },
  );
  it("requires confirmation before switching from DeepSeek to OpenAI and keeps both identities", async () => {
    const original = await bridge.selectModel(selection());
    const rows = await providers.setApiKey("openai", "sk-offline");
    const openai = rows.find((p) => p.providerId === "openai");
    expect(bridge.getSnapshot().activeModel).toEqual(original);
    const target = {
      sessionId: bridge.getSnapshot().sessionId,
      provider: "openai",
      modelId: "gpt-5.4",
      connectionId: openai?.connectionId,
    };
    await expect(bridge.selectModel(target)).rejects.toThrow(/确认切换/);
    expect(bridge.getSnapshot().activeModel).toEqual(original);
    const switched = await bridge.selectModel({ ...target, confirmConnectionChange: true });
    await providers.logout("deepseek");
    expect(bridge.getSnapshot().activeModel).toEqual(switched);
    expect(providers.connectionId("openai")).toBe(switched.connectionId);
  });
  it.each(["automatic", "manual", "disabled"] as const)(
    "keeps the %s title after a successful first reply and a duplicate send",
    async (mode) => {
      const choice = await bridge.selectModel(selection());
      expect(bridge.getTitleModel()).toBeNull();
      const result = Promise.withResolvers<Awaited<ReturnType<typeof runtime.completeSimple>>>();
      const complete = vi.spyOn(runtime, "completeSimple").mockReturnValue(result.promise);
      const transport = vi.fn(
        async () =>
          new Response(
            'data: {"choices":[{"index":0,"delta":{"content":"private assistant response"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "content-type": "text/event-stream" } },
          ),
      );
      const stream = runtime.streamSimple.bind(runtime);
      vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, o) =>
        stream(m, c, { ...o, fetch: transport, maxRetries: 0 }),
      );
      if (mode !== "disabled") bridge.setTitleModel({ ...choice, thinkingLevel: "off" });
      expect(bridge.getDefaultModel()).toBeNull();

      await bridge.send({ ...request, clientRequestId: "a" });

      if (mode === "disabled") {
        await vi.waitFor(() => expect(bridge.getSnapshot().status).toBe("idle"));
        expect(bridge.getSnapshot().title).toBe("hello");
        expect(complete).not.toHaveBeenCalled();
        return;
      }
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
      const [, context, options] = complete.mock.calls[0];
      expect(context.messages).toEqual([
        { role: "user", content: "hello", timestamp: expect.any(Number) },
      ]);
      expect(context.tools).toBeUndefined();
      expect(options).toMatchObject({ maxRetries: 0, reasoning: undefined });
      if (mode === "manual") await bridge.renameSession(current().sessionId, "我的标题");
      result.resolve({
        content: [{ type: "text", text: "自动标题" }],
        stopReason: "stop",
      } as Awaited<ReturnType<typeof runtime.completeSimple>>);
      await new Promise((resolve) => setImmediate(resolve));
      expect(bridge.getSnapshot().title).toBe(mode === "manual" ? "我的标题" : "自动标题");
      await bridge.send({ ...request, clientRequestId: "a" });
      expect(complete).toHaveBeenCalledTimes(1);
      bridge.setTitleModel(null);
    },
  );
  it("restores an explicitly confirmed connection from the Pi branch", async () => {
    const selected = await bridge.selectModel({ ...selection(), thinkingLevel: "high" });
    current().sessionManager.appendMessage({
      role: "user",
      content: "local only",
      timestamp: Date.now(),
    });
    await bridge.dispose();
    await start();
    expect(bridge.getSnapshot().activeModel).toEqual(selected);
  });

  it("does not replace an unavailable historic model on restore", async () => {
    const manager = SessionManager.create(root, join(root, "sessions"));
    manager.appendModelChange("deepseek", "removed-model");
    manager.appendMessage({ role: "user", content: "old", timestamp: Date.now() });
    await bridge.dispose();
    await start();
    expect(bridge.getSnapshot().activeModel?.modelId).toBe("removed-model");
    const prompt = vi.spyOn(current().session, "prompt").mockResolvedValue();
    await expect(bridge.send(request)).rejects.toThrow();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("rejects switching during a turn or with pending messages, and rejects stale sends", async () => {
    const active = await bridge.selectModel(selection());
    const slot = current();
    const prompt = vi.spyOn(slot.session, "prompt").mockResolvedValue();
    await expect(
      bridge.send({ ...request, expectedModel: { ...active, modelId: "other" } }),
    ).rejects.toThrow(/模型/);
    expect(prompt).not.toHaveBeenCalled();
    slot.status = "running";
    await expect(bridge.selectModel(selection())).rejects.toThrow(/运行/);
    await expect(providers.logout("deepseek")).rejects.toThrow(/运行/);
    slot.status = "idle";
    slot.queuedMessages.push({} as SessionSlot["queuedMessages"][number]);
    await expect(bridge.selectModel(selection())).rejects.toThrow(/队列/);
    slot.queuedMessages = [];
    await expect(bridge.selectModel({ ...selection(), thinkingLevel: "medium" })).rejects.toThrow(
      /推理/,
    );
  });
});
