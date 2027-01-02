import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveSessionTitle, toQueuedDto } from "../src/bridge/event-mapper.js";
import { removeSlotQueued, reorderSlotQueued, updateSlotQueued } from "../src/bridge/queue.js";
import type { SessionSlot, TrackedQueuedMessage } from "../src/bridge/types.js";
import { CocoBridge } from "../src/bridge.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import {
  encodeMessageQuotesMarker,
  encodeUiActionMarker,
  formatMessageQuotesPrompt,
  normalizeMessages,
  parseMessageQuotesMarker,
  parseUserMessageMarkers,
  stripMessageMarkers,
  stripMessageQuotesMarker,
} from "../src/messages.js";
import { SessionMetaStore } from "../src/session-meta.js";

function createQueueTestSlot(initialItems: TrackedQueuedMessage[], isStreaming = true) {
  const live = {
    steering: initialItems.filter((i) => !i.paused && i.mode === "steer").map((i) => i.promptText),
    followUp: initialItems
      .filter((i) => !i.paused && i.mode === "follow_up")
      .map((i) => i.promptText),
  };
  const slot = {
    sessionId: "s-q",
    queuedMessages: [...initialItems],
    queueChain: Promise.resolve(),
    isMutatingQueue: false,
    session: {
      get isStreaming() {
        return isStreaming;
      },
      clearQueue: () => {
        const snapshot = { steering: [...live.steering], followUp: [...live.followUp] };
        live.steering = [];
        live.followUp = [];
        return snapshot;
      },
      steer: vi.fn(async (text: string) => {
        live.steering.push(text);
      }),
      followUp: vi.fn(async (text: string) => {
        live.followUp.push(text);
      }),
    },
  } as unknown as SessionSlot;
  const callbacks = {
    emitQueueUpdated: vi.fn(),
    emitSessionUpdated: vi.fn(),
  };
  return { slot, live, callbacks };
}

describe("message quotes markers and turnMeta normalization", () => {
  it("round-trips quotes safely including --> sequences and strips spoofed markers", () => {
    const quotes = [
      {
        id: "q-1",
        sourceMessageId: "m-1",
        role: "assistant" as const,
        text: "arrow a --> b\nline 2",
      },
    ];
    const encoded = encodeMessageQuotesMarker(quotes);
    const prompt = `${encoded}请解释这段${formatMessageQuotesPrompt(quotes)}`;
    const parsed = parseMessageQuotesMarker(prompt);
    expect(parsed.quotes).toEqual(quotes);
    expect(parsed.text).toBe("请解释这段");

    expect(stripMessageQuotesMarker(`${encoded}hello`)).toBe("hello");
    expect(deriveSessionTitle(undefined, `${encoded}我的问题`)).toBe("我的问题");
  });

  it("ignores invalid quotes marker payloads", () => {
    const bad = '<!-- coco:quotes:[{"id":"","role":"bogus","text":""}] -->\nhi';
    const parsed = parseMessageQuotesMarker(bad);
    expect(parsed.quotes).toBeUndefined();
    expect(parsed.text).toBe(bad);
  });

  it("parses both uiAction and quotes markers regardless of order", () => {
    const uiAction = { id: "act-1", actionType: "retry", label: "Retry" };
    const quotes = [{ id: "q-1", sourceMessageId: "m-0", role: "user" as const, text: "original" }];
    const uiMarker = encodeUiActionMarker(uiAction);
    const qMarker = encodeMessageQuotesMarker(quotes);
    const block = formatMessageQuotesPrompt(quotes);

    const p1 = parseUserMessageMarkers(`${uiMarker}${qMarker}body${block}`);
    expect(p1).toEqual({ text: "body", uiAction, quotes });

    const p2 = parseUserMessageMarkers(`${qMarker}${uiMarker}body${block}`);
    expect(p2).toEqual({ text: "body", uiAction, quotes });

    expect(stripMessageMarkers(`${uiMarker}${qMarker}clean`)).toBe("clean");
  });

  it("merges consecutive assistant messages, updates leafEntryId, and sums turnMeta", () => {
    const messages = normalizeMessages([
      { id: "u1", role: "user", content: "hi", timestamp: 1_700_000_000_000 },
      {
        id: "a1",
        role: "assistant",
        provider: "anthropic",
        model: "claude-sonnet",
        thinkingLevel: "medium",
        stopReason: "toolUse",
        durationMs: 1_000,
        usage: {
          input: 100,
          output: 40,
          reasoning: 10,
          cacheRead: 20,
          cacheWrite: 5,
          totalTokens: 165,
          cost: {
            input: 0.001,
            output: 0.001,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0.002,
            totalFromProvider: true,
          },
        },
        content: [{ type: "toolCall", id: "tc-1", name: "read", arguments: { path: "a.ts" } }],
        timestamp: 1_700_000_001_000,
      },
      {
        role: "toolResult",
        toolCallId: "tc-1",
        isError: false,
        content: [{ type: "text", text: "ok" }],
      },
      {
        id: "a2",
        role: "assistant",
        provider: "anthropic",
        model: "claude-sonnet",
        thinkingLevel: "high",
        stopReason: "stop",
        durationMs: 2_000,
        usage: {
          input: 150,
          output: 80,
          reasoning: 20,
          cacheRead: 30,
          cacheWrite: 0,
          totalTokens: 260,
          cost: {
            input: 0.001,
            output: 0.002,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0.003,
            totalFromProvider: true,
          },
        },
        content: [{ type: "text", text: "all done" }],
        timestamp: 1_700_000_002_500,
      },
    ]);

    expect(messages).toHaveLength(2);
    const assistant = messages[1];
    expect(assistant?.id).toBe("a1");
    expect(assistant?.leafEntryId).toBe("a2");
    expect(assistant?.text).toBe("all done");
    expect(assistant?.turnMeta).toMatchObject({
      model: { provider: "anthropic", modelId: "claude-sonnet", thinkingLevel: "high" },
      durationMs: 3_000,
      stopReason: "stop",
      outputTokensPerSec: 40,
      usage: {
        input: 250,
        output: 120,
        reasoning: 30,
        cacheRead: 50,
        cacheWrite: 5,
        costTotal: 0.005,
        costFromProvider: true,
      },
    });
  });
});

describe("SessionMetaStore single-message fields", () => {
  it("persists and clears pinnedHistoryId, fork lineage, and side-panel placement", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = new SessionMetaStore(db);
      store.set("s1", {
        pinnedHistoryId: "m-42",
        forkedFromSessionId: "s0",
        forkedFromMessageId: "m-10",
        parentSessionId: "parent-1",
        placement: "side-panel",
      });
      expect(store.get("s1")).toEqual({
        pinnedHistoryId: "m-42",
        forkedFromSessionId: "s0",
        forkedFromMessageId: "m-10",
        parentSessionId: "parent-1",
        placement: "side-panel",
      });
      store.set("s1", {
        pinnedHistoryId: undefined,
        forkedFromSessionId: undefined,
        forkedFromMessageId: undefined,
        parentSessionId: undefined,
        placement: undefined,
      });
      expect(store.get("s1")).toEqual({});
      expect(store.entries()).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});

describe("queue reorder, update, and remove", () => {
  const baseItem = (
    id: string,
    text: string,
    mode: "steer" | "follow_up" = "follow_up",
    paused = false,
  ): TrackedQueuedMessage => ({
    id,
    text,
    promptText: text,
    mode,
    paused,
    createdAt: "2027-01-01T00:00:00.000Z",
  });

  it("reorders live queued items and clamps target index", async () => {
    const { slot, live, callbacks } = createQueueTestSlot([
      baseItem("q1", "first"),
      baseItem("q2", "second"),
      baseItem("q3", "third"),
    ]);

    const res = await reorderSlotQueued(slot, "q3", 0, callbacks);
    expect(res).toEqual({ ok: true, outcome: "reordered" });
    expect(slot.queuedMessages.map((i) => i.id)).toEqual(["q3", "q1", "q2"]);
    expect(live.followUp).toEqual(["third", "first", "second"]);
    expect(callbacks.emitQueueUpdated).toHaveBeenCalledTimes(1);

    const clampRes = await reorderSlotQueued(slot, "q3", 99, callbacks);
    expect(clampRes).toEqual({ ok: true, outcome: "reordered" });
    expect(slot.queuedMessages.map((i) => i.id)).toEqual(["q1", "q2", "q3"]);
  });

  it("returns already_started and preserves remaining live items if target left Pi queue", async () => {
    const { slot, live, callbacks } = createQueueTestSlot([
      baseItem("q1", "first"),
      baseItem("q2", "second"),
    ]);
    live.followUp.shift(); // simulate Pi consuming "first"

    const res = await reorderSlotQueued(slot, "q1", 1, callbacks);
    expect(res).toEqual({ ok: false, outcome: "already_started" });
    expect(live.followUp).toEqual(["second"]);
  });

  it("updates the exact occurrence when duplicate messages exist and preserves quotes markers", async () => {
    const quote = { id: "qt-1", sourceMessageId: "m-1", role: "assistant" as const, text: "ref" };
    const first: TrackedQueuedMessage = {
      ...baseItem("q1", "same"),
      quotes: [quote],
      promptText: `${encodeMessageQuotesMarker([quote])}same${formatMessageQuotesPrompt([quote])}`,
    };
    const second = baseItem("q2", "same");
    const { slot, live, callbacks } = createQueueTestSlot([first, second]);

    const res = await updateSlotQueued(slot, "q1", "updated text", callbacks);
    expect(res.ok).toBe(true);
    expect(res.outcome).toBe("updated");
    expect(res.item?.text).toBe("updated text");
    expect(res.item?.quotes).toEqual([quote]);
    expect(live.followUp[0]).toContain("<!-- coco:quotes:");
    expect(live.followUp[0]).toContain("updated text");
    expect(live.followUp[1]).toBe("same");

    const firstItem = slot.queuedMessages[0];
    if (!firstItem) throw new Error("missing queued item");
    const dto = toQueuedDto(firstItem);
    expect(dto.updatedAt).toBeTruthy();
    expect(dto.quotes).toEqual([quote]);
  });

  it("updates paused items without touching live queue and removes items cleanly", async () => {
    const { slot, callbacks } = createQueueTestSlot(
      [baseItem("q1", "paused draft", "follow_up", true)],
      false,
    );
    const updated = await updateSlotQueued(slot, "q1", "revised draft", callbacks);
    expect(updated).toMatchObject({
      ok: true,
      outcome: "updated",
      item: { text: "revised draft" },
    });

    const missing = await removeSlotQueued(slot, "nope", callbacks);
    expect(missing).toEqual({ ok: false, outcome: "not_found" });

    const removed = await removeSlotQueued(slot, "q1", callbacks);
    expect(removed).toEqual({ ok: true, outcome: "removed" });
    expect(slot.queuedMessages).toHaveLength(0);
  });
});

describe("CocoBridge pinMessage, forkSession, and quotes", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createTestBridge() {
    const root = mkdtempSync(join(tmpdir(), "coco-smf-"));
    dirs.push(root);
    const modelRuntime = await ModelRuntime.create({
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
      agentDir: join(root, "agent"),
      sessionsDir: join(root, "sessions"),
      modelRuntime,
      approvalTimeoutMs: 5_000,
    });
    return bridge;
  }

  function seedHistory(bridge: CocoBridge, sessionId: string) {
    const slot = (
      bridge as unknown as {
        slots: Map<
          string,
          {
            sessionManager: {
              appendMessage: (msg: Record<string, unknown>) => string;
              getSessionFile: () => string | undefined;
            };
          }
        >;
      }
    ).slots.get(sessionId);
    if (!slot) throw new Error("missing slot");
    const u1 = slot.sessionManager.appendMessage({
      role: "user",
      content: [{ type: "text", text: "第一轮提问" }],
      timestamp: 1_700_000_000_000,
    });
    const a1 = slot.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "第一轮回答" }],
      api: "openai-responses",
      provider: "openai",
      model: "gpt-5",
      stopReason: "stop",
      usage: {
        input: 10,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 1_700_000_001_000,
      durationMs: 500,
    });
    const u2 = slot.sessionManager.appendMessage({
      role: "user",
      content: [{ type: "text", text: "第二轮提问" }],
      timestamp: 1_700_000_002_000,
    });
    const a2 = slot.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "第二轮回答" }],
      api: "openai-responses",
      provider: "openai",
      model: "gpt-5",
      stopReason: "stop",
      usage: {
        input: 20,
        output: 30,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 50,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 1_700_000_003_000,
      durationMs: 800,
    });
    return { u1, a1, u2, a2 };
  }

  it("pins and unpins messages and rejects nonexistent message IDs", async () => {
    const bridge = await createTestBridge();
    try {
      const sid = bridge.getSnapshot().sessionId;
      const { u1, a1 } = seedHistory(bridge, sid);

      await expect(bridge.pinMessage(sid, "missing-id")).rejects.toThrow(/not found/i);

      await bridge.pinMessage(sid, a1);
      expect(bridge.getSnapshot(sid).pinnedHistoryId).toBe(a1);

      await bridge.pinMessage(sid, u1);
      expect(bridge.getSnapshot(sid).pinnedHistoryId).toBe(u1);

      await bridge.pinMessage(sid, null);
      expect(bridge.getSnapshot(sid).pinnedHistoryId).toBeUndefined();
    } finally {
      await bridge.dispose();
    }
  });

  it("forks a session at a mid-conversation message without mutating the source session", async () => {
    const bridge = await createTestBridge();
    try {
      const sid = bridge.getSnapshot().sessionId;
      const { a1, u2 } = seedHistory(bridge, sid);

      const branched = await bridge.forkSession({
        sessionId: sid,
        upToMessageId: a1,
        mode: "branch",
      });
      expect(branched.sessionId).not.toBe(sid);
      const forkedSnap = bridge.getSnapshot(branched.sessionId);
      expect(forkedSnap.messages.map((m) => m.text)).toEqual(["第一轮提问", "第一轮回答"]);
      expect(forkedSnap.forkedFrom).toEqual({ sessionId: sid, messageId: a1 });

      // Source session keeps all 4 messages untouched.
      expect(bridge.getSnapshot(sid).messages).toHaveLength(4);

      // beforeMessage on u2 creates a branch ending at a1 with prefillUserText returned.
      const editFork = await bridge.forkSession({
        sessionId: sid,
        upToMessageId: u2,
        mode: "branch",
        beforeMessage: true,
        prefillUserText: "第二轮提问",
      });
      expect(editFork.prefillText).toBe("第二轮提问");
      expect(bridge.getSnapshot(editFork.sessionId).messages.map((m) => m.text)).toEqual([
        "第一轮提问",
        "第一轮回答",
      ]);

      // text mode formats prior conversation into prefillText.
      const textFork = await bridge.forkSession({
        sessionId: sid,
        upToMessageId: a1,
        mode: "text",
      });
      expect(textFork.prefillText).toContain("第一轮提问");
      expect(textFork.prefillText).toContain("第一轮回答");
      expect(bridge.getSnapshot(textFork.sessionId).messages).toHaveLength(0);
    } finally {
      await bridge.dispose();
    }
  });

  it("keeps side-panel sessions isolated from reusable drafts", async () => {
    const bridge = await createTestBridge();
    try {
      const mainId = bridge.getSnapshot().sessionId;
      const side = await bridge.createSession({
        title: "侧边对话",
        parentSessionId: mainId,
        placement: "side-panel",
      });
      expect(side.session.placement).toBe("side-panel");
      expect(side.session.parentSessionId).toBe(mainId);

      const reused = await bridge.createSession({ reuseEmpty: true });
      expect(reused.sessionId).not.toBe(side.sessionId);
    } finally {
      await bridge.dispose();
    }
  });
});
