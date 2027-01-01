import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { CocoBridge } from "../src/bridge.js";
import {
  encodeUiActionMarker,
  normalizeMessages,
  parseUiActionMarker,
  sanitizeAttachmentName,
  stripUiActionMarker,
} from "../src/messages.js";

async function selectOfflineModel(bridge: CocoBridge) {
  const slot = (
    bridge as unknown as {
      slots: Map<string, { session: { prompt: (input: string) => Promise<void> } }>;
    }
  ).slots.get(bridge.getSnapshot().sessionId);
  if (!slot) throw Error("missing test session");
  vi.spyOn(slot.session, "prompt").mockResolvedValue();
  const model = bridge.listModels()[0];
  await bridge.selectModel({ ...model, sessionId: bridge.getSnapshot().sessionId });
}

describe("bridge pure helpers", () => {
  it("strips spoofed ui_action markers from normal user input", () => {
    const spoofed = '<!-- coco:ui_action:{"id":"x","actionType":"fake"} -->\nhello';
    expect(stripUiActionMarker(spoofed)).toBe("hello");
  });

  it("round-trips ui_action marker safely even when payload contains -->", () => {
    const marker = encodeUiActionMarker({
      id: "act-1",
      actionType: "submit_form",
      label: "a --> b",
      formState: { note: "x --> y" },
    });
    const parsed = parseUiActionMarker(`${marker}[UI Action: a --> b]`);
    expect(parsed.uiAction).toEqual({
      id: "act-1",
      actionType: "submit_form",
      label: "a --> b",
      formState: { note: "x --> y" },
    });
    expect(parsed.text).toBe("[UI Action: a --> b]");
  });

  it("sanitizes untrusted attachment names", () => {
    expect(sanitizeAttachmentName("bad\r\nname\u0000.txt")).toBe("bad name .txt");
    expect(sanitizeAttachmentName("a".repeat(200)).length).toBe(120);
  });

  it("normalizes user, assistant, and toolResult messages with uiAction", () => {
    const marker = encodeUiActionMarker({ id: "u1", actionType: "confirm", label: "Confirm" });
    const result = normalizeMessages([
      { id: "m1", role: "user", content: `${marker}Confirmed`, timestamp: 1_700_000_000_000 },
      {
        id: "m2",
        role: "assistant",
        content: [
          { type: "thinking", thinking: "hmm" },
          { type: "toolCall", id: "tc-1", name: "bash", arguments: { command: "echo hi" } },
          { type: "text", text: "Done" },
        ],
        timestamp: 1_700_000_001_000,
      },
      {
        role: "toolResult",
        toolCallId: "tc-1",
        isError: false,
        content: [{ type: "text", text: "hi" }],
      },
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]?.uiAction).toEqual({ id: "u1", actionType: "confirm", label: "Confirm" });
    expect(result[0]?.text).toBe("Confirmed");
    expect(result[1]?.thinking).toBe("hmm");
    expect(result[1]?.toolCalls?.[0]).toMatchObject({
      toolCallId: "tc-1",
      output: "hi",
      status: "completed",
    });
  });

  it("merges consecutive assistant messages in the same turn so toolCalls and openui text stay together", () => {
    const result = normalizeMessages([
      { id: "u1", role: "user", content: "深圳的天气如何", timestamp: 1_700_000_000_000 },
      {
        id: "a1",
        role: "assistant",
        content: [
          { type: "thinking", thinking: "step1 " },
          {
            type: "toolCall",
            id: "tc-weather",
            name: "weather_current",
            arguments: { city: "深圳" },
          },
        ],
        timestamp: 1_700_000_001_000,
      },
      {
        role: "toolResult",
        toolCallId: "tc-weather",
        isError: false,
        durationMs: 2,
        content: [{ type: "text", text: '{"temp":18}' }],
        details: {
          dataRef: "ref_weather_1",
          uiHint: {
            pinned: true,
            view: "record",
            title: "深圳 · 实时天气",
            system: "studio.weather",
            operationId: "studio.weather.current",
          },
        },
      },
      {
        id: "a2",
        role: "assistant",
        content: [
          { type: "thinking", thinking: "step2" },
          {
            type: "text",
            text: '```openui\nroot = WeatherCard("ref_weather_1")\n```\n深圳现在大部晴朗。',
          },
        ],
        timestamp: 1_700_000_002_000,
      },
      { id: "u2", role: "user", content: "明天呢", timestamp: 1_700_000_003_000 },
      {
        id: "a3",
        role: "assistant",
        content: [{ type: "text", text: "明天晴。" }],
        timestamp: 1_700_000_004_000,
      },
    ]);

    expect(result).toHaveLength(4);
    expect(result[0]?.id).toBe("u1");
    expect(result[1]).toMatchObject({
      id: "a1",
      role: "assistant",
      thinking: "step1 step2",
      text: '```openui\nroot = WeatherCard("ref_weather_1")\n```\n深圳现在大部晴朗。',
      timestamp: new Date(1_700_000_002_000).toISOString(),
    });
    expect(result[1]?.toolCalls).toHaveLength(1);
    expect(result[1]?.toolCalls?.[0]).toMatchObject({
      toolCallId: "tc-weather",
      dataRef: "ref_weather_1",
      status: "completed",
      durationMs: 2,
      uiHint: {
        pinned: true,
        view: "record",
        title: "深圳 · 实时天气",
        system: "studio.weather",
        operationId: "studio.weather.current",
      },
    });
    expect(result[2]?.id).toBe("u2");
    expect(result[3]).toMatchObject({ id: "a3", role: "assistant", text: "明天晴。" });
  });
});

describe("CocoBridge monotonic seq across reset", () => {
  it("delivers session_reset and subsequent events to already-connected subscribers", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-bridge-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    const abort = new AbortController();
    const received: Array<{ type: string; seq: number }> = [];
    const subPromise = (async () => {
      for await (const ev of bridge.subscribe(0, abort.signal)) {
        received.push({ type: ev.type, seq: ev.seq });
        if (received.length >= 2) break;
      }
    })();

    try {
      const before = bridge.getSnapshot().lastSeq;
      await bridge.reset();
      await bridge.reset();
      await subPromise;

      expect(received[0]?.type).toBe("session_reset");
      expect(received[1]?.type).toBe("session_reset");
      expect(received[0]?.seq ?? 0).toBeGreaterThan(before);
      expect(received[1]?.seq ?? 0).toBeGreaterThan(received[0]?.seq ?? 0);
    } finally {
      abort.abort();
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("CocoBridge multi-session management", () => {
  it("supports creating, switching, renaming, pinning, archiving, and deleting sessions", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-multisession-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      const firstId = bridge.getSnapshot().sessionId;
      const created = await bridge.createSession({ title: "工作规划" });
      expect(created.sessionId).not.toBe(firstId);
      expect(created.session.title).toBe("工作规划");

      const listAfterCreate = await bridge.listSessions();
      expect(listAfterCreate).toHaveLength(2);

      // Pin first session -> sorts ahead of second session.
      const pinned = await bridge.pinSession(firstId, true);
      expect(pinned.pinned).toBe(true);
      const listAfterPin = await bridge.listSessions();
      expect(listAfterPin[0]?.sessionId).toBe(firstId);

      // Rename & switch without losing either session.
      const renamed = await bridge.renameSession(created.sessionId, "产品设计");
      expect(renamed.title).toBe("产品设计");
      const snap = await bridge.selectSession(firstId);
      expect(snap.sessionId).toBe(firstId);

      // Archive second session.
      const archived = await bridge.archiveSession(created.sessionId, true);
      expect(archived.archived).toBe(true);

      // Delete active session -> switches cleanly to remaining session (or creates one).
      const del = await bridge.deleteSession(firstId);
      expect(del.ok).toBe(true);
      expect(del.nextSessionId).not.toBe(firstId);
    } finally {
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("CocoBridge P0/P1 session resilience", () => {
  it("marks stale inFlightTurn as interrupted_by_restart without replaying", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-restart-"));
    const sessionsDir = join(root, ".pi", "sessions");
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, "sessions-meta.json"),
      JSON.stringify({
        "crashed-session": {
          unread: false,
          inFlightTurn: { startedAt: "2026-12-28T10:00:00.000Z" },
        },
      }),
      "utf8",
    );

    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir,
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      await bridge.dispose();
      // Re-read persisted metadata indirectly via a fresh bridge instance.
      const runtime2 = await ModelRuntime.create({
        credentials: {
          read: async () => undefined,
          list: async () => [],
          modify: async (_id, fn) => fn(undefined),
          delete: async () => {},
        },
        modelsPath: null,
        refreshOnCreate: false,
      });
      const { openDomainDb } = await import("../src/domain/storage/db.js");
      const { SessionMetaStore } = await import("../src/session-meta.js");
      const verifyDb = await openDomainDb({
        dbPath: join(sessionsDir, "coco-state.sqlite"),
      });
      const meta = new SessionMetaStore(verifyDb);
      expect(meta.get("crashed-session").inFlightTurn).toBeUndefined();
      expect(meta.get("crashed-session").lastTurnFailure?.reason).toBe("interrupted_by_restart");
      verifyDb.close();
      await runtime2.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("increments serverEpoch across restarts and requires sessionId for approval actions", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-epoch-approval-"));
    const runtime1 = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge1 = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime1,
      approvalTimeoutMs: 5_000,
    });

    try {
      const epoch1 = bridge1.getSnapshot().serverEpoch;
      await expect(
        bridge1.submitAction({
          kind: "approval",
          id: "ap-missing-session",
          payload: { decision: "approve" },
        }),
      ).rejects.toThrow(/sessionId is required/i);
      await bridge1.dispose();

      const runtime2 = await ModelRuntime.create({
        credentials: {
          read: async () => undefined,
          list: async () => [],
          modify: async (_id, fn) => fn(undefined),
          delete: async () => {},
        },
        modelsPath: null,
        refreshOnCreate: false,
      });
      const bridge2 = await CocoBridge.create({
        workspaceDir: root,
        agentDir: join(root, ".pi"),
        sessionsDir: join(root, ".pi", "sessions"),
        modelRuntime: runtime2,
        approvalTimeoutMs: 5_000,
      });
      try {
        expect(bridge2.getSnapshot().serverEpoch).toBe(epoch1 + 1);
      } finally {
        await bridge2.dispose();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("applies session ownership to default snapshots, replay, live events and deletion", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-stream-iso-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    const person = (actorId: string) => ({
      kind: "user" as const,
      actorId,
      authMode: "local" as const,
      displayName: actorId,
      roles: ["operator" as const],
      scopes: ["*"],
    });
    const alice = person("alice"),
      bob = person("bob");
    const abort = new AbortController();
    try {
      const a = await bridge.createSession({}, alice);
      const baseline = bridge.getSnapshot(a.sessionId).lastSeq;
      const b = await bridge.createSession({}, bob);
      await bridge.renameSession(a.sessionId, "Alice only", alice);
      const stream = bridge.subscribe(baseline, abort.signal, a.sessionId, alice);
      expect((await stream.next()).value?.sessionId).toBe(a.sessionId);
      const next = stream.next();
      await bridge.renameSession(b.sessionId, "Bob only", bob);
      await bridge.renameSession(a.sessionId, "Alice again", alice);
      expect((await next).value?.sessionId).toBe(a.sessionId);
      await expect(bridge.getSnapshotOrLoad(b.sessionId, alice)).rejects.toThrow(/access/);
      expect((await bridge.getSnapshotOrLoad(undefined, alice)).sessionId).toBe(a.sessionId);
      expect((await bridge.listSessions(alice)).map((x) => x.sessionId)).toEqual([a.sessionId]);
      await bridge.deleteSession(a.sessionId, alice);
      expect((await stream.next()).value?.type).toBe("session_deleted");
      await stream.return(undefined);
    } finally {
      abort.abort();
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("replays control events without resync when only background deltas overflow the ring buffer", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-stream-iso-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      const focusId = bridge.getSnapshot().sessionId;
      // Record a control event via rename, then overflow with >4000 background deltas.
      await bridge.renameSession(focusId, "焦点会话");
      const afterRenameSeq = bridge.getSnapshot().lastSeq;
      await bridge.renameSession(focusId, "焦点会话 v2");

      const internal = bridge as unknown as {
        emit: (payload: Record<string, unknown>) => unknown;
      };
      for (let i = 0; i < 4050; i += 1) {
        internal.emit({
          type: "text_delta",
          sessionId: "noisy-bg-session",
          turnId: "bg-t1",
          delta: "x",
        });
      }

      const abort = new AbortController();
      const gotFocus: Array<{ type: string; seq: number }> = [];
      for await (const ev of bridge.subscribe(afterRenameSeq, abort.signal, focusId)) {
        gotFocus.push({ type: ev.type, seq: ev.seq });
        if (ev.type === "session_updated" || ev.type === "resync_required") break;
      }
      abort.abort();
      expect(gotFocus.some((e) => e.type === "resync_required")).toBe(false);
      expect(gotFocus.some((e) => e.type === "session_updated")).toBe(true);

      // The noisy background session itself DOES get resync_required.
      const abortBg = new AbortController();
      const bgIter = bridge.subscribe(afterRenameSeq, abortBg.signal, "noisy-bg-session");
      const firstBg = await bgIter.next();
      abortBg.abort();
      expect(firstBg.value?.type).toBe("resync_required");
    } finally {
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("coalesces concurrent ensureSlot loads and supports idempotent markSessionRead", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-coalesce-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      const created = await bridge.createSession({ title: "冷加载目标" });
      // Pi flushes session .jsonl files lazily once a message exists on the session.
      const internal1 = bridge as unknown as {
        slots: Map<string, { sessionManager: { appendMessage: (m: unknown) => void } }>;
      };
      internal1.slots.get(created.sessionId)?.sessionManager.appendMessage({
        role: "user",
        content: [{ type: "text", text: "persisted hello" }],
        timestamp: Date.now() - 5_000,
      });
      // Create a newer persisted session so `created` is NOT auto-mounted on reopen.
      const newer = await bridge.createSession({ title: "最新会话" });
      internal1.slots.get(newer.sessionId)?.sessionManager.appendMessage({
        role: "user",
        content: [{ type: "text", text: "newer hello" }],
        timestamp: Date.now(),
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await bridge.dispose();

      const runtime2 = await ModelRuntime.create({
        credentials: {
          read: async () => undefined,
          list: async () => [],
          modify: async (_id, fn) => fn(undefined),
          delete: async () => {},
        },
        modelsPath: null,
        refreshOnCreate: false,
      });
      const bridge2 = await CocoBridge.create({
        workspaceDir: root,
        agentDir: join(root, ".pi"),
        sessionsDir: join(root, ".pi", "sessions"),
        modelRuntime: runtime2,
        maxLoadedSlots: 1,
        approvalTimeoutMs: 5_000,
      });
      try {
        const internal2 = bridge2 as unknown as {
          mountSlot: (...args: unknown[]) => Promise<unknown>;
        };
        const origMount = internal2.mountSlot.bind(bridge2);
        let mountCount = 0;
        internal2.mountSlot = async (...args: unknown[]) => {
          mountCount += 1;
          return origMount(...args);
        };

        // Trigger two concurrent selects on an unmounted disk session.
        const [s1, s2] = await Promise.all([
          bridge2.selectSession(created.sessionId),
          bridge2.selectSession(created.sessionId),
        ]);
        expect(s1.sessionId).toBe(created.sessionId);
        expect(s2.sessionId).toBe(created.sessionId);
        expect(mountCount).toBe(1);

        const markRes = await bridge2.markSessionRead(created.sessionId);
        expect(markRes).toEqual({ ok: true });
      } finally {
        await bridge2.dispose();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns cached SendResult for retried clientRequestId", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-idempotent-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    await runtime.setRuntimeApiKey("deepseek", "offline-fake");
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      await selectOfflineModel(bridge);
      const sid = bridge.getSnapshot().sessionId;
      const first = await bridge.send({
        sessionId: sid,
        text: "你好",
        mode: "auto",
        capabilities: { genui: "none" },
        clientRequestId: "req-1",
      });
      const retry = await bridge.send({
        sessionId: sid,
        text: "你好",
        mode: "auto",
        capabilities: { genui: "none" },
        clientRequestId: "req-1",
      });
      expect(first).toEqual({ accepted: true, dispatch: "started" });
      expect(retry).toEqual(first);
    } finally {
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("triggers start_timeout watchdog and clears startingSince on stalled prompt", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-timeout-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    await runtime.setRuntimeApiKey("deepseek", "offline-fake");
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
      startTimeoutMs: 40,
    });

    try {
      await selectOfflineModel(bridge);
      const sid = bridge.getSnapshot().sessionId;
      const internal = bridge as unknown as {
        slots: Map<
          string,
          { session: { prompt: () => Promise<void>; abort: () => Promise<void> } }
        >;
      };
      const slot = internal.slots.get(sid);
      expect(slot).toBeDefined();
      if (slot) {
        slot.session.prompt = () => new Promise<void>(() => {});
        slot.session.abort = async () => {};
      }

      await bridge.send({
        sessionId: sid,
        text: "stalled",
        mode: "auto",
        capabilities: { genui: "none" },
      });
      expect(bridge.getSnapshot(sid).startingSince).toBeTruthy();

      await new Promise((resolve) => setTimeout(resolve, 100));
      const snap = bridge.getSnapshot(sid);
      expect(snap.status).toBe("idle");
      expect(snap.startingSince).toBeUndefined();
      expect(snap.lastTurnFailure?.reason).toBe("start_timeout");
    } finally {
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves queued messages as paused drafts on stop and supports withdrawQueued", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-queue-"));
    const runtime = await ModelRuntime.create({
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async (_id, fn) => fn(undefined),
        delete: async () => {},
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    await runtime.setRuntimeApiKey("deepseek", "offline-fake");
    const bridge = await CocoBridge.create({
      workspaceDir: root,
      agentDir: join(root, ".pi"),
      sessionsDir: join(root, ".pi", "sessions"),
      modelRuntime: runtime,
      approvalTimeoutMs: 5_000,
    });

    try {
      await selectOfflineModel(bridge);
      const sid = bridge.getSnapshot().sessionId;
      const steering: string[] = [];
      const followUp: string[] = [];
      const internal = bridge as unknown as {
        slots: Map<
          string,
          {
            session: {
              isStreaming: boolean;
              followUp: (t: string) => Promise<void>;
              steer: (t: string) => Promise<void>;
              clearQueue: () => { steering: string[]; followUp: string[] };
              abort: () => Promise<void>;
            };
          }
        >;
      };
      const slot = internal.slots.get(sid);
      expect(slot).toBeDefined();
      if (slot) {
        Object.defineProperty(slot.session, "isStreaming", { value: true, configurable: true });
        slot.session.followUp = async (t) => {
          followUp.push(t);
        };
        slot.session.steer = async (t) => {
          steering.push(t);
        };
        slot.session.clearQueue = () => {
          const out = { steering: [...steering], followUp: [...followUp] };
          steering.length = 0;
          followUp.length = 0;
          return out;
        };
        slot.session.abort = async () => {};
      }

      const retry = () =>
        bridge.send({
          sessionId: sid,
          text: "第一条排队",
          mode: "follow_up",
          capabilities: { genui: "none" },
          clientRequestId: "same",
        });
      const [q1, duplicate] = await Promise.all([retry(), retry()]);
      expect(duplicate).toEqual(q1);
      expect(followUp).toHaveLength(1);
      const q2 = await bridge.send({
        sessionId: sid,
        text: "第二条排队",
        mode: "follow_up",
        capabilities: { genui: "none" },
      });
      expect(q1.dispatch).toBe("queued");
      expect(q2.dispatch).toBe("queued");
      expect(bridge.getSnapshot(sid).queuedMessages).toHaveLength(2);
      // Queued messages stay out of the main transcript until delivered.
      expect(bridge.getSnapshot(sid).messages).toHaveLength(0);

      // Withdraw first live item while keeping second intact.
      const withdrawn = await bridge.withdrawQueued(sid, q1.queuedItemId ?? "");
      expect(withdrawn.ok).toBe(true);
      expect(withdrawn.outcome).toBe("withdrawn");
      expect(followUp).toEqual(["第二条排队"]);

      // Stop pauses remaining queued item as a draft instead of losing it.
      await bridge.stop(sid);
      const afterStop = bridge.getSnapshot(sid);
      expect(afterStop.queuedMessages).toHaveLength(1);
      expect(afterStop.queuedMessages[0]?.paused).toBe(true);
      expect(afterStop.queuedMessages[0]?.text).toBe("第二条排队");
      expect(followUp).toEqual([]);
    } finally {
      await bridge.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
