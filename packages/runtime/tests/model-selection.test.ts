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

  it("settles queued prompts with persistent Pi ids and never replays a running answer as history", async () => {
    await bridge.selectModel(selection());
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let calls = 0;
    const stream = runtime.streamSimple.bind(runtime);
    vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, options) =>
      stream(m, c, {
        ...options,
        maxRetries: 0,
        fetch: async () => {
          if (++calls === 1) {
            first.resolve();
            await release.promise;
          } else {
            second.resolve();
            await finish.promise;
          }
          const choices = [{ index: 0, delta: { content: "identical" }, finish_reason: "stop" }];
          return new Response(`data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        },
      }),
    );
    const sessionId = current().sessionId;
    const controller = new AbortController();
    const settled = (async () => {
      for await (const event of bridge.subscribe(
        bridge.getSnapshot().lastSeq,
        controller.signal,
        sessionId,
      ))
        if (event.type === "turn_end") return event.transcript;
    })();
    try {
      await bridge.send(request);
      await first.promise;
      await bridge.send({ ...request, mode: "follow_up" });
      release.resolve();
      await second.promise;
      const running = bridge.getSnapshot();
      expect(running.activeTurnText).toBe("identical");
      expect(running.messages.map((m) => m.role)).toEqual(["user", "user"]);
      finish.resolve();
      const transcript = await settled;
      expect(transcript?.optimisticIds).toEqual(running.messages.map((m) => m.id));
      const messages = bridge.getSnapshot().messages;
      expect(transcript?.messages).toEqual(messages);
      expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
      expect(messages[1]?.id).not.toEqual(messages[3]?.id);
      await bridge.dispose();
      await start();
      expect((await bridge.getSnapshotOrLoad(sessionId)).messages.map((m) => m.id)).toEqual(
        messages.map((m) => m.id),
      );
    } finally {
      release.resolve();
      finish.resolve();
      controller.abort();
    }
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

  it("only reuses pristine drafts matching the latest explicit default", async () => {
    const original = await bridge.selectModel({ ...selection(), thinkingLevel: "max" });
    const originalId = bridge.getSnapshot().sessionId;
    const startChat = () => bridge.createSession({ reuseEmpty: true });
    const selected = { ...original, thinkingLevel: "high" as const };
    bridge.setDefaultModel(selected);
    const fresh = await startChat();
    expect(fresh.sessionId).not.toBe(originalId);
    expect(fresh.session.model).toEqual(selected);
    expect((await startChat()).sessionId).toBe(fresh.sessionId);
    expect(bridge.getSnapshot(originalId).activeModel).toEqual(original);
    await bridge.renameSession(fresh.sessionId, "留作草稿");
    expect((await startChat()).sessionId).not.toBe(fresh.sessionId);
    bridge.setDefaultModel(null);
    expect((await startChat()).session.model).toBeNull();
    bridge.setDefaultModel(original);
    expect((await startChat()).sessionId).toBe(originalId);
  });
  it("uses independent saved conversation and title models on the first turn after restarting", async () => {
    const { provider, connectionId } = selection();
    const chat = {
      provider,
      connectionId,
      modelId: "deepseek-v4-pro",
      thinkingLevel: "high" as const,
    };
    const title = {
      provider,
      connectionId,
      modelId: "deepseek-flash",
      thinkingLevel: "low" as const,
    };
    bridge.setDefaultModel(chat);
    bridge.setTitleModel(title);
    await bridge.dispose();
    await start();
    await bridge.createSession({ reuseEmpty: true });
    const chosen = bridge.getSnapshot().activeModel;
    expect(bridge.getModelUsage(bridge.getSnapshot().sessionId)?.cacheHitPercent).toBeNull();
    expect(chosen).toMatchObject({ modelId: chat.modelId, thinkingLevel: chat.thinkingLevel });
    const calls: Array<{ model: string; reasoning_effort: string; messages: unknown[] }> = [];
    const transport: typeof fetch = async (_, init) => {
      const payload = JSON.parse(String(init?.body));
      calls.push(payload);
      const text = payload.model === title.modelId ? "项目进度周报" : "assistant response";
      const chunk = {
        usage: {
          prompt_tokens: 100,
          completion_tokens: 10,
          prompt_cache_hit_tokens: 60,
          prompt_tokens_details: { cache_write_tokens: 10 },
        },
        choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }],
      };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    };
    const stream = runtime.streamSimple.bind(runtime);
    vi.spyOn(runtime, "streamSimple").mockImplementation((m, c, o) =>
      stream(m, c, { ...o, fetch: transport, maxRetries: 0 }),
    );
    await bridge.send({ ...request, expectedModel: chosen });
    await vi.waitFor(() => expect(bridge.getSnapshot().title).toBe("项目进度周报"));
    expect(calls.map((p) => [p.model, p.reasoning_effort])).toEqual([
      [chat.modelId, "high"],
      [title.modelId, "low"],
    ]);
    expect(JSON.stringify(calls[1].messages)).not.toContain("assistant response");
    expect(bridge.getModelUsage(bridge.getSnapshot().sessionId)).toMatchObject({
      tokens: { input: 30, output: 10, cacheRead: 60, cacheWrite: 10, total: 110 },
      contextWindow: 1000000,
      contextTokens: 110,
      cacheHitPercent: 60,
    });
    expect(bridge.getSnapshot().activeModel).toEqual(chosen);
    const id = bridge.getSnapshot().sessionId;
    await bridge.dispose();
    await start();
    expect((await bridge.selectSession(id)).title).toBe("项目进度周报");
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
