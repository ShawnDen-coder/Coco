import type {
  ActiveModel,
  ApprovalRecord,
  ChatMessage,
  CocoEvent,
  ModelInfo,
  QueuedMessage,
  SessionStatus,
  SessionSummary,
  ToolCallView,
  TurnAttention,
  TurnFailure,
  UiActionStateDto,
} from "@/lib/orpc";
import type { InvalidatedEntityInfo } from "@/renderers/block-types";

export interface CocoState {
  startup: "loading" | "ready" | "failed";
  connected: boolean;
  sessionId: string;
  sessionTitle: string;
  sessions: SessionSummary[];
  status: SessionStatus;
  messages: ChatMessage[];
  pinnedHistoryId: string | null;
  forkedFrom: { sessionId: string; messageId?: string } | null;
  activeTurnId: string;
  activeTurnStartedAt: string | null;
  activeTurnText: string;
  activeTurnThinking: string;
  activeTools: ToolCallView[];
  pendingApprovals: ApprovalRecord[];
  queuedMessages: QueuedMessage[];
  uiActionStates: Record<string, UiActionStateDto>;
  invalidatedEntities: Record<string, InvalidatedEntityInfo>;
  startingSince: string | null;
  lastTurnFailure: TurnFailure | null;
  lastTurnAttention: TurnAttention | null;
  activeModel: ActiveModel | null;
  models: ModelInfo[];
  serverEpoch: number;
  error: string | null;
}

export const initialCocoState: CocoState = {
  startup: "loading",
  connected: false,
  sessionId: "",
  sessionTitle: "新对话",
  sessions: [],
  status: "idle",
  messages: [],
  pinnedHistoryId: null,
  forkedFrom: null,
  activeTurnId: "",
  activeTurnStartedAt: null,
  activeTurnText: "",
  activeTurnThinking: "",
  activeTools: [],
  pendingApprovals: [],
  queuedMessages: [],
  uiActionStates: {},
  invalidatedEntities: {},
  startingSince: null,
  lastTurnFailure: null,
  lastTurnAttention: null,
  activeModel: null,
  models: [],
  serverEpoch: 0,
  error: null,
};

/**
 * Draft sessions ("新对话") stay hidden from sidebar lists and command search
 * until at least one message has been sent (or a turn is actively running).
 */
export function hasStartedSession(session: SessionSummary): boolean {
  if (session.placement === "side-panel") return false;
  return session.messageCount > 0 || session.status !== "idle";
}

export function sortSessions(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function upsertSession(
  sessions: SessionSummary[],
  incoming: SessionSummary,
): SessionSummary[] {
  const idx = sessions.findIndex((s) => s.sessionId === incoming.sessionId);
  if (idx === -1) {
    return sortSessions([incoming, ...sessions]);
  }
  const next = [...sessions];
  next[idx] = incoming;
  return sortSessions(next);
}

function reduceToolEvent(
  prev: CocoState,
  event: Extract<CocoEvent, { type: "tool_start" | "tool_update" | "tool_end" }>,
): CocoState {
  switch (event.type) {
    case "tool_start": {
      if (prev.activeTools.some((t) => t.toolCallId === event.toolCallId)) return prev;
      const nextTool: ToolCallView = {
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        argsSummary: event.argsSummary,
        output: "",
        status: "running",
      };
      return {
        ...prev,
        activeTools: [...prev.activeTools, nextTool],
      };
    }

    case "tool_update":
      return {
        ...prev,
        activeTools: prev.activeTools.map((t) =>
          t.toolCallId === event.toolCallId ? { ...t, output: event.outputDelta } : t,
        ),
      };

    case "tool_end":
      return {
        ...prev,
        activeTools: prev.activeTools.map((t) =>
          t.toolCallId === event.toolCallId
            ? {
                ...t,
                output: event.resultSummary,
                status: event.isError ? "error" : "completed",
                durationMs: event.durationMs,
                ...(event.dataRef ? { dataRef: event.dataRef } : {}),
                ...(event.hasMore !== undefined ? { hasMore: event.hasMore } : {}),
                ...(event.outcome ? { outcome: event.outcome } : {}),
                ...(event.recoveryHint ? { recoveryHint: event.recoveryHint } : {}),
                ...(event.uiHint ? { uiHint: event.uiHint } : {}),
                ...(event.steps ? { steps: event.steps } : {}),
              }
            : t,
        ),
      };
  }
}

function finishTurn(prev: CocoState, event: Extract<CocoEvent, { type: "turn_end" }>): CocoState {
  const transcript = event.transcript;
  const optimistic = new Set(transcript?.optimisticIds);
  const nextMessages = transcript
    ? [...prev.messages.filter((message) => !optimistic.has(message.id)), ...transcript.messages]
    : prev.activeTurnText || prev.activeTurnThinking || prev.activeTools.length > 0
      ? [
          ...prev.messages,
          {
            id: `turn-${event.turnId || event.seq}`,
            role: "assistant" as const,
            text: prev.activeTurnText,
            thinking: prev.activeTurnThinking || undefined,
            toolCalls: prev.activeTools.length > 0 ? prev.activeTools : undefined,
            timestamp: event.ts,
          },
        ]
      : prev.messages;

  return {
    ...prev,
    status: "idle",
    messages: nextMessages,
    activeTurnId: "",
    activeTurnStartedAt: null,
    activeTurnText: "",
    activeTurnThinking: "",
    activeTools: [],
    pendingApprovals: [],
    startingSince: null,
  };
}

/**
 * Pure reducer applying a single CocoEvent to client state with ID-level deduplication.
 * Session-scoped streaming events targeting a non-active background session never
 * pollute the active chat transcript; they only update sidebar session summaries.
 */
export function reduceCocoEvent(prev: CocoState, event: CocoEvent): CocoState {
  if (event.type === "session_updated") {
    const isActive = event.session.sessionId === prev.sessionId;
    return {
      ...prev,
      sessions: upsertSession(prev.sessions, event.session),
      ...(isActive
        ? {
            sessionTitle: event.session.title,
            status: event.session.status,
            lastTurnFailure: event.session.lastTurnFailure ?? null,
            lastTurnAttention: event.session.lastTurnAttention ?? null,
          }
        : {}),
    };
  }

  if (event.type === "session_deleted") {
    const deletedActive = event.sessionId === prev.sessionId;
    return {
      ...prev,
      sessions: prev.sessions.filter((s) => s.sessionId !== event.sessionId),
      ...(deletedActive ? { error: "当前对话已被删除，请切换到其他对话或新建对话。" } : {}),
    };
  }

  if (event.type === "session_reset") {
    return {
      ...prev,
      sessionId: event.sessionId,
      sessionTitle: "新对话",
      status: "idle",
      messages: [],
      pinnedHistoryId: null,
      forkedFrom: null,
      activeTurnId: "",
      activeTurnStartedAt: null,
      activeTurnText: "",
      activeTurnThinking: "",
      activeTools: [],
      pendingApprovals: [],
      queuedMessages: [],
      uiActionStates: {},
      invalidatedEntities: {},
      startingSince: null,
      lastTurnFailure: null,
      lastTurnAttention: null,
      error: null,
    };
  }

  if (event.type === "entity_invalidated") {
    if (event.entityUris.length === 0) return prev;
    const nextInvalidated = { ...prev.invalidatedEntities };
    for (const uri of event.entityUris) {
      nextInvalidated[uri] = {
        at: event.ts,
        newPreimageHash: event.newPreimageHash,
        reason: event.reason,
      };
    }
    return {
      ...prev,
      invalidatedEntities: nextInvalidated,
    };
  }

  const isBackground = Boolean(
    event.sessionId && prev.sessionId && event.sessionId !== prev.sessionId,
  );

  if (event.type === "session_status") {
    const nextSessions = event.sessionId
      ? prev.sessions.map((s) =>
          s.sessionId === event.sessionId ? { ...s, status: event.status } : s,
        )
      : prev.sessions;
    return {
      ...prev,
      sessions: nextSessions,
      ...(isBackground ? {} : { status: event.status }),
    };
  }

  if (event.type === "turn_failure") {
    const targetId = event.sessionId || prev.sessionId;
    const nextSessions = prev.sessions.map((s) =>
      s.sessionId === targetId
        ? {
            ...s,
            lastTurnFailure: event.failure ?? undefined,
            ...(event.failure ? { lastTurnAttention: undefined } : {}),
          }
        : s,
    );
    if (isBackground) return { ...prev, sessions: nextSessions };
    return {
      ...prev,
      sessions: nextSessions,
      lastTurnFailure: event.failure,
      startingSince: event.failure ? null : prev.startingSince,
      ...(event.failure
        ? {
            status: "idle" as const,
            activeTurnId: "",
            activeTurnStartedAt: null,
            activeTurnText: "",
            activeTurnThinking: "",
            activeTools: [],
            pendingApprovals: [],
            lastTurnAttention: null,
          }
        : {}),
    };
  }

  if (event.type === "turn_attention") {
    const targetId = event.sessionId || prev.sessionId;
    const nextSessions = prev.sessions.map((s) =>
      s.sessionId === targetId ? { ...s, lastTurnAttention: event.attention ?? undefined } : s,
    );
    if (isBackground) return { ...prev, sessions: nextSessions };
    return {
      ...prev,
      sessions: nextSessions,
      lastTurnAttention: event.attention,
    };
  }

  // Ignore non-status streaming deltas belonging to background sessions.
  if (isBackground) {
    return prev;
  }

  if (
    event.type !== "turn_start" &&
    "turnId" in event &&
    event.turnId &&
    prev.activeTurnId &&
    event.turnId !== prev.activeTurnId
  )
    return prev;
  switch (event.type) {
    case "model_changed":
      return {
        ...prev,
        activeModel: {
          connectionId: event.connectionId,
          provider: event.provider,
          modelId: event.modelId,
          thinkingLevel: event.thinkingLevel,
        },
      };

    case "user_message":
      if (prev.messages.some((m) => m.id === event.message.id)) return prev;
      return {
        ...prev,
        messages: [...prev.messages, event.message],
      };

    case "pinned_message_changed":
      return {
        ...prev,
        pinnedHistoryId: event.historyId,
      };

    case "turn_start":
      return {
        ...prev,
        status: "running",
        activeTurnId: event.turnId,
        activeTurnStartedAt: event.ts,
        activeTurnText: "",
        activeTurnThinking: "",
        activeTools: [],
        startingSince: null,
        lastTurnFailure: null,
        lastTurnAttention: null,
        error: null,
      };

    case "text_delta":
      return {
        ...prev,
        startingSince: null,
        activeTurnText: prev.activeTurnText + event.delta,
      };

    case "thinking_delta":
      return {
        ...prev,
        activeTurnThinking: prev.activeTurnThinking + event.delta,
      };

    case "tool_start":
    case "tool_update":
    case "tool_end":
      return reduceToolEvent(prev, event);

    case "approval_required":
      if (prev.pendingApprovals.some((a) => a.approvalId === event.approval.approvalId)) {
        return prev;
      }
      return {
        ...prev,
        status: "waiting_approval",
        pendingApprovals: [...prev.pendingApprovals, event.approval],
      };

    case "approval_resolved":
      return {
        ...prev,
        pendingApprovals: prev.pendingApprovals.filter((a) => a.approvalId !== event.approvalId),
      };

    case "turn_end":
      return finishTurn(prev, event);

    case "queue_updated":
      return {
        ...prev,
        queuedMessages: event.items,
        sessions: prev.sessions.map((s) =>
          s.sessionId === (event.sessionId || prev.sessionId)
            ? { ...s, queuedCount: event.items.length }
            : s,
        ),
      };

    case "ui_action_updated":
      return {
        ...prev,
        uiActionStates: {
          ...prev.uiActionStates,
          [event.state.actionId]: event.state,
        },
      };

    case "error":
      return { ...prev, error: event.message };

    default:
      return prev;
  }
}
