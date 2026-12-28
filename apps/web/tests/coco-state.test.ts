import { describe, expect, it } from "vitest";
import { initialCocoState, reduceCocoEvent } from "../src/hooks/coco-state";

const ts = "2026-12-27T15:00:00.000Z";

describe("reduceCocoEvent", () => {
  it("drives a complete turn lifecycle with tool and approval deduplication", () => {
    let state = { ...initialCocoState, authenticated: true, sessionId: "s-1" };

    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      type: "user_message",
      message: { id: "u-1", role: "user", text: "Hi", timestamp: ts },
    });
    // Duplicate user_message is ignored
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      type: "user_message",
      message: { id: "u-1", role: "user", text: "Hi", timestamp: ts },
    });
    expect(state.messages).toHaveLength(1);

    state = reduceCocoEvent(state, { seq: 3, ts, type: "turn_start", turnId: "t-1" });
    expect(state.status).toBe("running");
    expect(state.activeTurnId).toBe("t-1");

    state = reduceCocoEvent(state, { seq: 4, ts, type: "thinking_delta", delta: "plan " });
    state = reduceCocoEvent(state, { seq: 5, ts, type: "text_delta", delta: "Hel" });
    state = reduceCocoEvent(state, { seq: 6, ts, type: "text_delta", delta: "lo" });

    state = reduceCocoEvent(state, {
      seq: 7,
      ts,
      type: "tool_start",
      turnId: "t-1",
      toolCallId: "tc-1",
      toolName: "bash",
      argsSummary: "ls",
    });
    state = reduceCocoEvent(state, {
      seq: 8,
      ts,
      type: "tool_start",
      turnId: "t-1",
      toolCallId: "tc-1",
      toolName: "bash",
      argsSummary: "ls",
    });
    expect(state.activeTools).toHaveLength(1);

    state = reduceCocoEvent(state, {
      seq: 9,
      ts,
      type: "tool_update",
      turnId: "t-1",
      toolCallId: "tc-1",
      outputDelta: "a.txt",
    });
    state = reduceCocoEvent(state, {
      seq: 10,
      ts,
      type: "tool_end",
      turnId: "t-1",
      toolCallId: "tc-1",
      isError: false,
      resultSummary: "a.txt\nb.txt",
      durationMs: 12,
    });

    const approval = {
      approvalId: "ap-1",
      turnId: "t-1",
      toolCallId: "tc-2",
      toolName: "bash",
      riskLevel: "high" as const,
      preview: "rm -rf tmp",
      expiresAt: ts,
    };
    state = reduceCocoEvent(state, { seq: 11, ts, type: "approval_required", approval });
    state = reduceCocoEvent(state, { seq: 12, ts, type: "approval_required", approval });
    expect(state.status).toBe("waiting_approval");
    expect(state.pendingApprovals).toHaveLength(1);

    state = reduceCocoEvent(state, {
      seq: 13,
      ts,
      type: "approval_resolved",
      approvalId: "ap-1",
      decision: "approve",
    });
    expect(state.pendingApprovals).toHaveLength(0);

    state = reduceCocoEvent(state, {
      seq: 14,
      ts,
      type: "turn_end",
      turnId: "t-1",
      stopReason: "completed",
    });
    expect(state.status).toBe("idle");
    expect(state.activeTurnId).toBe("");
    expect(state.messages).toHaveLength(2);
    expect(state.messages[1]).toMatchObject({
      id: "turn-t-1",
      role: "assistant",
      text: "Hello",
      thinking: "plan ",
      toolCalls: [{ toolCallId: "tc-1", status: "completed", output: "a.txt\nb.txt" }],
    });
  });

  it("handles model_changed, error, and session_reset cleanly", () => {
    let state = {
      ...initialCocoState,
      authenticated: true,
      sessionId: "s-1",
      messages: [{ id: "m-1", role: "user" as const, text: "old", timestamp: ts }],
    };

    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      type: "model_changed",
      provider: "openai-codex",
      modelId: "gpt-5-codex",
    });
    expect(state.activeModel).toEqual({
      provider: "openai-codex",
      modelId: "gpt-5-codex",
      thinkingLevel: undefined,
    });

    state = reduceCocoEvent(state, { seq: 2, ts, type: "error", code: "x", message: "boom" });
    expect(state.error).toBe("boom");

    state = reduceCocoEvent(state, { seq: 3, ts, type: "session_reset", sessionId: "s-2" });
    expect(state.sessionId).toBe("s-2");
    expect(state.messages).toEqual([]);
    expect(state.error).toBeNull();
    expect(state.activeModel?.provider).toBe("openai-codex");
  });

  it("isolates background concurrent session events while updating sidebar summaries", () => {
    const baseSession = {
      sessionId: "s-1",
      title: "主对话",
      status: "idle" as const,
      archived: false,
      pinned: false,
      unread: false,
      messageCount: 1,
      createdAt: ts,
      updatedAt: ts,
      model: null,
      pendingApprovalCount: 0,
    };
    const bgSession = {
      ...baseSession,
      sessionId: "s-2",
      title: "后台任务",
      updatedAt: "2026-12-27T15:01:00.000Z",
    };

    let state = {
      ...initialCocoState,
      authenticated: true,
      sessionId: "s-1",
      sessionTitle: "主对话",
      sessions: [bgSession, baseSession],
    };

    // Background streaming delta must not pollute active transcript.
    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      sessionId: "s-2",
      type: "text_delta",
      turnId: "bg-turn",
      delta: "secret background text",
    });
    expect(state.activeTurnText).toBe("");

    // Background status update updates only the sidebar summary.
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      sessionId: "s-2",
      type: "session_status",
      status: "running",
    });
    expect(state.status).toBe("idle");
    expect(state.sessions.find((s) => s.sessionId === "s-2")?.status).toBe("running");

    // session_updated updates active title & pins sort ahead.
    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      sessionId: "s-1",
      type: "session_updated",
      session: { ...baseSession, title: "重命名主对话", pinned: true },
    });
    expect(state.sessionTitle).toBe("重命名主对话");
    expect(state.sessions[0]?.sessionId).toBe("s-1");

    // session_deleted removes entry from sidebar list.
    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      type: "session_deleted",
      sessionId: "s-2",
    });
    expect(state.sessions.map((s) => s.sessionId)).toEqual(["s-1"]);
  });
});
