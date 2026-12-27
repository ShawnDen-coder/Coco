import type {
  ActiveModel,
  ApprovalRecord,
  ChatMessage,
  CocoEvent,
  ModelInfo,
  SessionStatus,
  ToolCallView,
} from "@/lib/orpc";

export interface CocoState {
  authChecked: boolean;
  authenticated: boolean;
  authRequired: boolean;
  connected: boolean;
  sessionId: string;
  status: SessionStatus;
  messages: ChatMessage[];
  activeTurnId: string;
  activeTurnText: string;
  activeTurnThinking: string;
  activeTools: ToolCallView[];
  pendingApprovals: ApprovalRecord[];
  activeModel: ActiveModel | null;
  models: ModelInfo[];
  error: string | null;
}

export const initialCocoState: CocoState = {
  authChecked: false,
  authenticated: false,
  authRequired: true,
  connected: false,
  sessionId: "",
  status: "idle",
  messages: [],
  activeTurnId: "",
  activeTurnText: "",
  activeTurnThinking: "",
  activeTools: [],
  pendingApprovals: [],
  activeModel: null,
  models: [],
  error: null,
};

/** Pure reducer applying a single CocoEvent to client state with ID-level deduplication. */
export function reduceCocoEvent(prev: CocoState, event: CocoEvent): CocoState {
  switch (event.type) {
    case "session_status":
      return { ...prev, status: event.status };

    case "session_reset":
      return {
        ...prev,
        sessionId: event.sessionId,
        status: "idle",
        messages: [],
        activeTurnId: "",
        activeTurnText: "",
        activeTurnThinking: "",
        activeTools: [],
        pendingApprovals: [],
        error: null,
      };

    case "model_changed":
      return {
        ...prev,
        activeModel: {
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

    case "turn_start":
      return {
        ...prev,
        status: "running",
        activeTurnId: event.turnId,
        activeTurnText: "",
        activeTurnThinking: "",
        activeTools: [],
        error: null,
      };

    case "text_delta":
      return {
        ...prev,
        activeTurnText: prev.activeTurnText + event.delta,
      };

    case "thinking_delta":
      return {
        ...prev,
        activeTurnThinking: prev.activeTurnThinking + event.delta,
      };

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
              }
            : t,
        ),
      };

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

    case "turn_end": {
      const nextMessages =
        prev.activeTurnText || prev.activeTurnThinking || prev.activeTools.length > 0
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
        activeTurnText: "",
        activeTurnThinking: "",
        activeTools: [],
        pendingApprovals: [],
      };
    }

    case "error":
      return { ...prev, error: event.message };

    default:
      return prev;
  }
}
