import { describe, expect, it, vi } from "vitest";
import { reportBlockerTool } from "../src/bridge/blocker-tool.js";
import { handlePiSessionEvent, type SessionEventHost } from "../src/bridge/event-mapper.js";
import type { SessionSlot } from "../src/bridge/types.js";
import type { CocoEvent, ToolCallView } from "../src/rpc/types.js";

function makeTestHarness(tools: ToolCallView[] = []) {
  const emitted: Array<{ type: string; [key: string]: unknown }> = [];
  const metaStore = new Map<string, Record<string, unknown>>();
  const slot = {
    sessionId: "s-1",
    status: "running",
    activeTurnId: "t-1",
    activeTurnText: "",
    activeTurnThinking: "",
    activeTools: new Map(tools.map((t) => [t.toolCallId, t])),
    activeCapabilities: { genui: "none" },
    inFlightReceiptIds: [],
    seenRequests: new Map(),
    queuedMessages: [],
    queueChain: Promise.resolve(),
    isMutatingQueue: false,
    createdAt: "2027-01-02T00:00:00.000Z",
    updatedAt: "2027-01-02T00:00:00.000Z",
    lastAccessAt: 0,
    firstMessage: "run task",
    messageCount: 1,
    selection: null,
    session: {
      messages: [{ role: "assistant", stopReason: "stop" }],
    },
    sessionManager: {
      getLeafId: () => "leaf-1",
      getLeafEntry: () => undefined,
      getEntry: () => undefined,
      getSessionFile: () => undefined,
      buildContextEntries: () => [],
    },
    approval: {
      getPending: () => [],
      denyAll: () => {},
    },
    pendingUiApprovals: new Map(),
    unsubscribe: () => {},
  } as unknown as SessionSlot;

  const host = {
    meta: {
      get: (id: string) => metaStore.get(id) ?? {},
      set: (id: string, patch: Record<string, unknown>) => {
        const next = { ...(metaStore.get(id) ?? {}), ...patch };
        metaStore.set(id, next);
        return next;
      },
    },
    providers: {
      recordFailure: (_sel: unknown, _status: unknown, msg?: string) => msg ?? "provider error",
    },
    emit: (payload: Record<string, unknown>) => {
      emitted.push(payload);
      return { ...payload, seq: emitted.length, ts: "2027-01-02T00:00:00.000Z" } as CocoEvent;
    },
    emitQueueUpdated: () => {},
    emitSessionUpdated: () => {},
    setSlotStatus: (target: SessionSlot, next: SessionSlot["status"]) => {
      target.status = next;
    },
    clearStartTimer: () => {},
    resetSlotTurn: (target: SessionSlot) => {
      target.run = undefined;
      target.activeTurnId = "";
      target.activeTurnText = "";
      target.activeTurnThinking = "";
      target.activeTools.clear();
      target.activeTurnAttention = undefined;
    },
    finishTitle: () => {},
  } as unknown as SessionEventHost;

  return { slot, host, emitted, metaStore };
}

describe("reportBlockerTool", () => {
  it("validates summary and invokes callback", async () => {
    const onReport = vi.fn();
    const tool = reportBlockerTool(onReport);

    const res = await tool.execute(
      "tc-1",
      { summary: "GitHub API 速率限制已超限，请配置 GITHUB_TOKEN" },
      undefined,
      undefined,
      undefined as never,
    );
    expect(onReport).toHaveBeenCalledWith("GitHub API 速率限制已超限，请配置 GITHUB_TOKEN");
    expect(res.details).toEqual({ outcome: "confirmed" });
  });

  it("rejects empty or blank summaries", async () => {
    const onReport = vi.fn();
    const tool = reportBlockerTool(onReport);

    const res = await tool.execute(
      "tc-2",
      { summary: "   " },
      undefined,
      undefined,
      undefined as never,
    );
    expect(onReport).not.toHaveBeenCalled();
    expect(res.details).toEqual({ outcome: "rejected" });
  });
});

describe("turn attention tracking in settleTurn", () => {
  it("persists explicit blocked attention reported during the turn", () => {
    const { slot, host, emitted, metaStore } = makeTestHarness();
    slot.activeTurnAttention = {
      kind: "blocked",
      message: "GitHub API 速率限制已超限，请配置 GITHUB_TOKEN",
      at: "2027-01-02T00:00:00.000Z",
    };

    handlePiSessionEvent(host, slot, { type: "agent_settled", aborted: false } as never);

    expect(slot.lastTurnAttention).toMatchObject({
      kind: "blocked",
      message: "GitHub API 速率限制已超限，请配置 GITHUB_TOKEN",
    });
    expect(metaStore.get("s-1")?.lastTurnAttention).toMatchObject({ kind: "blocked" });
    expect(emitted.find((e) => e.type === "turn_attention")).toMatchObject({
      type: "turn_attention",
      sessionId: "s-1",
      attention: { kind: "blocked" },
    });
  });

  it("derives blocked attention when the latest update_steps plan has a failed step", () => {
    const { slot, host } = makeTestHarness([
      {
        toolCallId: "tc-plan",
        toolName: "update_steps",
        argsSummary: "",
        output: "",
        status: "completed",
        steps: [
          { title: "拉取 issues", status: "failed" },
          { title: "汇总报告", status: "pending" },
        ],
      },
    ]);

    handlePiSessionEvent(host, slot, { type: "agent_settled", aborted: false } as never);

    expect(slot.lastTurnAttention).toMatchObject({
      kind: "blocked",
      message: "步骤失败：拉取 issues",
    });
  });

  it("derives tool_error only when the last visible tool call ended in error", () => {
    const trailingError = makeTestHarness([
      {
        toolCallId: "tc-1",
        toolName: "bash",
        argsSummary: "curl api",
        output: "403",
        status: "error",
      },
      {
        toolCallId: "tc-blocker",
        toolName: "report_blocker",
        argsSummary: "",
        output: "",
        status: "completed",
      },
    ]);
    handlePiSessionEvent(trailingError.host, trailingError.slot, {
      type: "agent_settled",
      aborted: false,
    } as never);
    expect(trailingError.slot.lastTurnAttention).toMatchObject({
      kind: "tool_error",
      message: "工具执行失败：bash",
    });

    const recovered = makeTestHarness([
      {
        toolCallId: "tc-1",
        toolName: "bash",
        argsSummary: "bad cmd",
        output: "fail",
        status: "error",
      },
      {
        toolCallId: "tc-2",
        toolName: "bash",
        argsSummary: "good cmd",
        output: "ok",
        status: "completed",
      },
    ]);
    handlePiSessionEvent(recovered.host, recovered.slot, {
      type: "agent_settled",
      aborted: false,
    } as never);
    expect(recovered.slot.lastTurnAttention).toBeUndefined();
  });

  it("clears previous attention on agent_start and ignores it on failed turns", () => {
    const { slot, host, emitted, metaStore } = makeTestHarness();
    slot.lastTurnAttention = {
      kind: "blocked",
      message: "old blocker",
      at: "2027-01-02T00:00:00.000Z",
    };

    handlePiSessionEvent(host, slot, { type: "agent_start" } as never);
    expect(slot.lastTurnAttention).toBeUndefined();
    expect(metaStore.get("s-1")?.lastTurnAttention).toBeUndefined();
    expect(emitted.find((e) => e.type === "turn_attention")).toMatchObject({
      type: "turn_attention",
      attention: null,
    });

    slot.activeTurnAttention = {
      kind: "blocked",
      message: "superseded by hard failure",
      at: "2027-01-02T00:00:00.000Z",
    };
    (slot.session as unknown as { messages: unknown[] }).messages = [
      { role: "assistant", stopReason: "error", errorMessage: "network down" },
    ];
    handlePiSessionEvent(host, slot, { type: "agent_settled", aborted: false } as never);
    expect(slot.lastTurnFailure).toMatchObject({ reason: "prompt_failed" });
    expect(slot.lastTurnAttention).toBeUndefined();
  });
});
