import { describe, expect, it } from "vitest";
import { hasStartedSession, initialCocoState, reduceCocoEvent } from "../renderer/hooks/coco-state";

const ts = "2026-12-27T15:00:00.000Z";

describe("reduceCocoEvent", () => {
  it("replaces only optimistic rows with the settled Pi message sequence", () => {
    const user = { id: "u", role: "user" as const, text: "Hi", timestamp: ts };
    const old = { ...user, id: "old" };
    const answer = { ...user, id: "a1", role: "assistant" as const, text: "reply" };
    const messages = [user, answer, { ...user, id: "u2" }, { ...answer, id: "a2" }];
    const prev = {
      ...initialCocoState,
      messages: [old, { ...user, id: "local1" }, { ...user, id: "local2" }],
      activeTurnId: "run",
      activeTurnText: "replyreply",
    };
    const next = reduceCocoEvent(prev, {
      type: "turn_end",
      turnId: "run",
      stopReason: "completed",
      seq: 4,
      ts,
      transcript: { optimisticIds: ["local1", "local2"], messages },
    });
    expect(next.messages).toEqual([old, ...messages]);
    expect(next.activeTurnText).toBe("");
  });
  it("keeps the current turn intact when old tools and completion events arrive", () => {
    const state = {
      ...initialCocoState,
      sessionId: "s",
      activeTurnId: "current",
      activeTurnText: "keep",
    };
    const base = { seq: 1, ts, sessionId: "s", turnId: "old" };
    for (const event of [
      { ...base, type: "tool_start", toolName: "read", toolCallId: "a", argsSummary: "" },
      { ...base, type: "turn_end", stopReason: "completed" },
      { ...base, type: "text_delta", delta: "discard" },
    ] as const)
      expect(reduceCocoEvent(state, event)).toBe(state);
  });
  it("drives a complete turn lifecycle with tool and approval deduplication", () => {
    let state = { ...initialCocoState, sessionId: "s-1" };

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
      startup: "ready" as const,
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
      startup: "ready" as const,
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

  it("handles queue_updated, turn_failure, and startingSince transitions", () => {
    let state = {
      ...initialCocoState,
      startup: "ready" as const,
      sessionId: "s-1",
      status: "running" as const,
      startingSince: ts,
      sessions: [
        {
          sessionId: "s-1",
          title: "主对话",
          status: "running" as const,
          archived: false,
          pinned: false,
          unread: false,
          messageCount: 1,
          createdAt: ts,
          updatedAt: ts,
          model: null,
          pendingApprovalCount: 0,
          queuedCount: 0,
        },
      ],
    };

    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      sessionId: "s-1",
      type: "queue_updated",
      items: [
        {
          id: "q-1",
          text: "下一步补充测试",
          mode: "follow_up",
          paused: false,
          createdAt: ts,
        },
      ],
    });
    expect(state.queuedMessages).toHaveLength(1);
    expect(state.sessions[0]?.queuedCount).toBe(1);

    // Background queue_updated must not leak into active queue.
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      sessionId: "s-other",
      type: "queue_updated",
      items: [],
    });
    expect(state.queuedMessages).toHaveLength(1);

    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      sessionId: "s-1",
      type: "turn_failure",
      failure: {
        reason: "start_timeout",
        message: "启动超时",
        at: ts,
      },
    });
    expect(state.status).toBe("idle");
    expect(state.startingSince).toBeNull();
    expect(state.lastTurnFailure?.reason).toBe("start_timeout");

    // turn_start clears lastTurnFailure and startingSince.
    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      sessionId: "s-1",
      type: "turn_start",
      turnId: "t-2",
    });
    expect(state.lastTurnFailure).toBeNull();
    expect(state.startingSince).toBeNull();
    expect(state.status).toBe("running");

    // session_reset clears queue and failure state.
    state = reduceCocoEvent(state, { seq: 5, ts, type: "session_reset", sessionId: "s-2" });
    expect(state.queuedMessages).toEqual([]);
    expect(state.lastTurnFailure).toBeNull();
    expect(state.startingSince).toBeNull();
  });

  it("propagates tool_end dataRef metadata, ui_action_updated, and entity_invalidated", () => {
    let state = { ...initialCocoState, sessionId: "s-1" };
    state = reduceCocoEvent(state, { seq: 1, ts, type: "turn_start", turnId: "t-1" });
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      type: "tool_start",
      turnId: "t-1",
      toolCallId: "tc-1",
      toolName: "query",
      argsSummary: "items",
    });
    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      type: "tool_end",
      turnId: "t-1",
      toolCallId: "tc-1",
      isError: false,
      resultSummary: "ok",
      dataRef: "ref_123",
      hasMore: true,
      outcome: "confirmed",
      recoveryHint: "none",
    });
    expect(state.activeTools[0]).toMatchObject({
      dataRef: "ref_123",
      hasMore: true,
      outcome: "confirmed",
      recoveryHint: "none",
    });

    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      sessionId: "s-1",
      type: "ui_action_updated",
      state: {
        sessionId: "s-1",
        actionId: "c1:a1",
        actionType: "item.update",
        status: "applied",
        result: { ok: true },
        updatedAt: ts,
      },
    });
    expect(state.uiActionStates["c1:a1"]?.status).toBe("applied");

    state = reduceCocoEvent(state, {
      seq: 5,
      ts,
      type: "entity_invalidated",
      entityUris: ["sys-a:scope-a:Item/1"],
      newPreimageHash: "abc123",
      reason: "action_applied",
    });
    expect(state.invalidatedEntities["sys-a:scope-a:Item/1"]).toMatchObject({
      newPreimageHash: "abc123",
      reason: "action_applied",
    });
  });

  it("ignores mismatched turnId deltas and clears orphaned streaming state on turn_failure", () => {
    let state = { ...initialCocoState, sessionId: "s-1" };
    state = reduceCocoEvent(state, { seq: 1, ts, type: "turn_start", turnId: "t-current" });
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      type: "text_delta",
      turnId: "t-stale",
      delta: "should ignore",
    });
    expect(state.activeTurnText).toBe("");

    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      type: "text_delta",
      turnId: "t-current",
      delta: "partial",
    });
    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      type: "turn_failure",
      failure: { reason: "prompt_failed", message: "boom", at: ts },
    });
    expect(state.activeTurnText).toBe("");
    expect(state.activeTools).toEqual([]);
    expect(state.status).toBe("idle");
  });

  it("preserves uiHint and dataRef across tool_end into completed messages", () => {
    let state = { ...initialCocoState, sessionId: "s-1" };
    state = reduceCocoEvent(state, { seq: 1, ts, type: "turn_start", turnId: "t-ui" });
    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      type: "tool_start",
      turnId: "t-ui",
      toolCallId: "tc-1",
      toolName: "cli_call",
      argsSummary: '{"operationId":"studio.shotgrid.find"}',
    });
    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      type: "tool_end",
      turnId: "t-ui",
      toolCallId: "tc-1",
      isError: false,
      resultSummary: '{"ok":true}',
      dataRef: "ref_abc",
      hasMore: true,
      uiHint: { view: "table", pinned: true, title: "Task 查询", statusField: "sg_status_list" },
    });
    expect(state.activeTools[0]?.uiHint?.view).toBe("table");
    expect(state.activeTools[0]?.dataRef).toBe("ref_abc");

    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      type: "turn_end",
      turnId: "t-ui",
      stopReason: "completed",
    });
    expect(state.messages[0]?.toolCalls?.[0]?.uiHint).toMatchObject({
      view: "table",
      pinned: true,
      title: "Task 查询",
    });
  });

  it("hides empty idle draft sessions until a message is sent or a turn starts", () => {
    const draft = {
      sessionId: "s-draft",
      title: "新对话",
      status: "idle" as const,
      archived: false,
      pinned: false,
      unread: false,
      messageCount: 0,
      createdAt: ts,
      updatedAt: ts,
      model: null,
      pendingApprovalCount: 0,
    };
    expect(hasStartedSession(draft)).toBe(false);
    expect(hasStartedSession({ ...draft, messageCount: 1 })).toBe(true);
    expect(hasStartedSession({ ...draft, status: "running" })).toBe(true);
  });

  it("syncs turn_failure and turn_attention for both active and background sessions", () => {
    const active = {
      sessionId: "s-1",
      title: "当前",
      status: "idle" as const,
      archived: false,
      pinned: false,
      unread: false,
      messageCount: 1,
      createdAt: ts,
      updatedAt: ts,
      model: null,
      pendingApprovalCount: 0,
      queuedCount: 0,
    };
    const bg = { ...active, sessionId: "s-2", title: "后台" };
    let state = {
      ...initialCocoState,
      startup: "ready" as const,
      sessionId: "s-1",
      sessions: [active, bg],
    };

    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      sessionId: "s-2",
      type: "turn_attention",
      attention: { kind: "blocked", message: "缺少 token", at: ts },
    });
    expect(state.lastTurnAttention).toBeNull();
    expect(state.sessions.find((s) => s.sessionId === "s-2")?.lastTurnAttention).toEqual({
      kind: "blocked",
      message: "缺少 token",
      at: ts,
    });

    state = reduceCocoEvent(state, {
      seq: 2,
      ts,
      sessionId: "s-2",
      type: "turn_failure",
      failure: { reason: "prompt_failed", message: "boom", at: ts },
    });
    expect(state.lastTurnFailure).toBeNull();
    const bgAfterFail = state.sessions.find((s) => s.sessionId === "s-2");
    expect(bgAfterFail?.lastTurnFailure?.reason).toBe("prompt_failed");
    expect(bgAfterFail?.lastTurnAttention).toBeUndefined();

    state = reduceCocoEvent(state, {
      seq: 3,
      ts,
      sessionId: "s-1",
      type: "turn_attention",
      attention: { kind: "tool_error", message: "工具执行失败：bash", at: ts },
    });
    expect(state.lastTurnAttention?.kind).toBe("tool_error");

    state = reduceCocoEvent(state, {
      seq: 4,
      ts,
      sessionId: "s-1",
      type: "turn_start",
      turnId: "t-2",
    });
    expect(state.lastTurnAttention).toBeNull();
  });
});
