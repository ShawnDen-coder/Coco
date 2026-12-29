import { randomUUID } from "node:crypto";
import type { AgentSessionEvent, SessionInfo } from "@earendil-works/pi-coding-agent";
import { DEFAULT_INLINE_TEXT_LEN, DEFAULT_SESSION_TITLE } from "../constants.js";
import type { ContextReceiptStore } from "../domain/context-receipts.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import { extractTextContent, stripUiActionMarker, summarizeToolArgs } from "../messages.js";
import type {
  ActiveModel,
  ChatMessage,
  CocoEvent,
  QueuedMessage,
  SessionStatus,
  SessionSummary,
  ToolCallView,
} from "../rpc/types.js";
import type { SessionMetaStore } from "../session-meta.js";
import { type ToolUiHint, ToolUiHintSchema } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { RawEventPayload, SessionSlot, TrackedQueuedMessage } from "./types.js";

const MAX_TOOL_OUTPUT_LEN = 4_000;

export function isDeltaEventType(type: CocoEvent["type"]): boolean {
  return type === "text_delta" || type === "thinking_delta" || type === "tool_update";
}

export function toQueuedDto(item: TrackedQueuedMessage): QueuedMessage {
  return {
    id: item.id,
    text: item.text,
    mode: item.mode,
    paused: item.paused,
    createdAt: item.createdAt,
    uiAction: item.uiAction,
  };
}

export function deriveSessionTitle(customTitle?: string, firstMessage?: string): string {
  const explicit = customTitle?.trim();
  if (explicit) return explicit;
  const cleaned = stripUiActionMarker(firstMessage ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return DEFAULT_SESSION_TITLE;
  return cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
}

export function getSlotActiveModel(slot: SessionSlot): ActiveModel | null {
  const model = slot.session?.model;
  if (!model) return null;
  return {
    provider: model.provider,
    modelId: model.id,
    thinkingLevel: slot.session.thinkingLevel,
  };
}

export function buildSummaryFromSlot(slot: SessionSlot, meta: SessionMetaStore): SessionSummary {
  const entry = meta.get(slot.sessionId);
  return {
    sessionId: slot.sessionId,
    title: deriveSessionTitle(slot.customTitle, slot.firstMessage),
    customTitle: slot.customTitle,
    groupId: entry.groupId,
    status: slot.status,
    archived: Boolean(entry.archived),
    pinned: Boolean(entry.pinned),
    unread: Boolean(entry.unread),
    messageCount: slot.messageCount,
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
    model: getSlotActiveModel(slot),
    pendingApprovalCount: slot.approval.getPending().length,
    queuedCount: slot.queuedMessages.length,
    lastError: slot.lastError,
    lastTurnFailure: slot.lastTurnFailure ?? entry.lastTurnFailure,
  };
}

export function buildSummaryFromDisk(info: SessionInfo, meta: SessionMetaStore): SessionSummary {
  const entry = meta.get(info.id);
  return {
    sessionId: info.id,
    title: deriveSessionTitle(info.name, info.firstMessage),
    customTitle: info.name,
    groupId: entry.groupId,
    status: "idle",
    archived: Boolean(entry.archived),
    pinned: Boolean(entry.pinned),
    unread: Boolean(entry.unread),
    messageCount: info.messageCount,
    createdAt: info.created.toISOString(),
    updatedAt: info.modified.toISOString(),
    model: null,
    pendingApprovalCount: 0,
    queuedCount: 0,
    lastTurnFailure: entry.lastTurnFailure,
  };
}

export interface SessionEventHost {
  meta: SessionMetaStore;
  dataSnapshots?: DataSnapshotStore;
  contextReceipts?: ContextReceiptStore;
  emit(payload: RawEventPayload): CocoEvent;
  emitQueueUpdated(slot: SessionSlot): void;
  emitSessionUpdated(slot: SessionSlot): void;
  setSlotStatus(slot: SessionSlot, next: SessionStatus): void;
  clearStartTimer(slot: SessionSlot): void;
  resetSlotTurn(slot: SessionSlot): void;
}

/**
 * Translates raw Pi `AgentSessionEvent` callbacks into Coco's monotonic event stream
 * and keeps session metadata/snapshots synchronized.
 */
export function handlePiSessionEvent(
  host: SessionEventHost,
  slot: SessionSlot,
  event: AgentSessionEvent,
): void {
  const sessionId = slot.sessionId;
  switch (event.type) {
    case "agent_start": {
      host.clearStartTimer(slot);
      host.resetSlotTurn(slot);
      slot.activeTurnId = randomUUID();
      slot.lastError = undefined;
      slot.lastTurnFailure = undefined;
      slot.updatedAt = nowIso();
      host.meta.set(sessionId, {
        inFlightTurn: { startedAt: slot.updatedAt },
        lastTurnFailure: undefined,
      });
      host.setSlotStatus(slot, "running");
      host.emit({ type: "turn_start", sessionId, turnId: slot.activeTurnId });
      host.emit({ type: "turn_failure", sessionId, failure: null });
      host.emitSessionUpdated(slot);
      break;
    }

    case "message_start": {
      const msg = event.message as { role?: string; content?: unknown } | undefined;
      if (msg?.role !== "user") break;
      const deliveredText = extractTextContent(msg.content);
      const matchIdx = slot.queuedMessages.findIndex(
        (item) => !item.paused && item.promptText === deliveredText,
      );
      if (matchIdx !== -1) {
        const [delivered] = slot.queuedMessages.splice(matchIdx, 1);
        if (delivered) {
          const userMessage: ChatMessage = {
            id: delivered.id,
            role: "user",
            text: delivered.text,
            uiAction: delivered.uiAction,
            timestamp: nowIso(),
          };
          slot.updatedAt = userMessage.timestamp;
          slot.messageCount += 1;
          host.emit({ type: "user_message", sessionId, message: userMessage });
          host.emitQueueUpdated(slot);
          host.emitSessionUpdated(slot);
        }
      }
      break;
    }

    case "message_update": {
      host.clearStartTimer(slot);
      const sub = event.assistantMessageEvent;
      if (sub.type === "text_delta") {
        slot.activeTurnText += sub.delta;
        host.emit({ type: "text_delta", sessionId, turnId: slot.activeTurnId, delta: sub.delta });
      } else if (sub.type === "thinking_delta") {
        slot.activeTurnThinking += sub.delta;
        host.emit({
          type: "thinking_delta",
          sessionId,
          turnId: slot.activeTurnId,
          delta: sub.delta,
        });
      }
      break;
    }

    case "tool_execution_start": {
      const toolView: ToolCallView = {
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        argsSummary: summarizeToolArgs(event.args),
        output: "",
        status: "running",
      };
      slot.activeTools.set(event.toolCallId, toolView);
      host.emit({
        type: "tool_start",
        sessionId,
        turnId: slot.activeTurnId,
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        argsSummary: toolView.argsSummary,
      });
      break;
    }

    case "tool_execution_update": {
      const delta = extractTextContent(event.partialResult?.content ?? event.partialResult);
      if (!delta) break;
      const sliced = delta.slice(0, MAX_TOOL_OUTPUT_LEN);
      const toolView = slot.activeTools.get(event.toolCallId);
      if (toolView) toolView.output = sliced;
      host.emit({
        type: "tool_update",
        sessionId,
        turnId: slot.activeTurnId,
        toolCallId: event.toolCallId,
        outputDelta: sliced,
      });
      break;
    }

    case "tool_execution_end": {
      const summary = extractTextContent(event.result?.content ?? event.result).slice(
        0,
        MAX_TOOL_OUTPUT_LEN,
      );
      const rawDetails = (event.result as { details?: Record<string, unknown> } | undefined)
        ?.details;
      let dataRef: string | undefined;
      let hasMore: boolean | undefined;
      let outcome: "confirmed" | "rejected" | "unknown" | undefined;
      let recoveryHint: string | undefined;
      let uiHint: ToolUiHint | undefined;
      if (rawDetails && typeof rawDetails === "object") {
        if (
          rawDetails.outcome === "confirmed" ||
          rawDetails.outcome === "rejected" ||
          rawDetails.outcome === "unknown"
        ) {
          outcome = rawDetails.outcome;
        }
        if (typeof rawDetails.recoveryHint === "string") {
          recoveryHint = rawDetails.recoveryHint.slice(0, DEFAULT_INLINE_TEXT_LEN);
        }
        if (rawDetails.uiHint && typeof rawDetails.uiHint === "object") {
          const parsedHint = ToolUiHintSchema.safeParse(rawDetails.uiHint);
          if (parsedHint.success) uiHint = parsedHint.data;
        }
        if (typeof rawDetails.dataRef === "string") {
          dataRef = rawDetails.dataRef;
          if (typeof rawDetails.hasMore === "boolean") hasMore = rawDetails.hasMore;
        } else if (rawDetails.data !== undefined && host.dataSnapshots) {
          try {
            const snap = host.dataSnapshots.put({
              sessionId,
              toolCallId: event.toolCallId,
              data: rawDetails.data,
            });
            dataRef = snap.dataRef;
            hasMore = snap.hasMore;
          } catch {
            // Oversized details must not crash the session event loop.
          }
        }
      }
      const toolView = slot.activeTools.get(event.toolCallId);
      if (toolView) {
        toolView.output = summary;
        toolView.status = event.isError ? "error" : "completed";
        toolView.durationMs = event.durationMs;
        if (dataRef) toolView.dataRef = dataRef;
        if (hasMore !== undefined) toolView.hasMore = hasMore;
        if (outcome) toolView.outcome = outcome;
        if (recoveryHint) toolView.recoveryHint = recoveryHint;
        if (uiHint) toolView.uiHint = uiHint;
      }
      host.emit({
        type: "tool_end",
        sessionId,
        turnId: slot.activeTurnId,
        toolCallId: event.toolCallId,
        isError: event.isError,
        resultSummary: summary,
        durationMs: event.durationMs,
        ...(dataRef ? { dataRef } : {}),
        ...(hasMore !== undefined ? { hasMore } : {}),
        ...(outcome ? { outcome } : {}),
        ...(recoveryHint ? { recoveryHint } : {}),
        ...(uiHint ? { uiHint } : {}),
      });
      break;
    }

    case "agent_settled": {
      host.clearStartTimer(slot);
      const finishedTurnId = slot.activeTurnId;
      host.resetSlotTurn(slot);
      slot.approval.denyAll("deny");
      if (!event.aborted && slot.inFlightReceiptIds.length > 0 && host.contextReceipts) {
        host.contextReceipts.markConsumed(slot.inFlightReceiptIds);
      }
      slot.inFlightReceiptIds = [];
      slot.updatedAt = nowIso();
      slot.messageCount = slot.session.messages.length;
      slot.diskPath = slot.sessionManager.getSessionFile() ?? slot.diskPath;
      // Always mark unread on completion; viewing clients explicitly call markRead
      // so server state stays accurate across multiple tabs and devices.
      host.meta.set(sessionId, { unread: true, inFlightTurn: undefined });

      // Preserve any undelivered queued messages as paused drafts when a turn ends aborted.
      if (event.aborted && slot.queuedMessages.some((item) => !item.paused)) {
        for (const item of slot.queuedMessages) {
          item.paused = true;
        }
        host.emitQueueUpdated(slot);
      }

      host.setSlotStatus(slot, "idle");
      host.emit({
        type: "turn_end",
        sessionId,
        turnId: finishedTurnId,
        stopReason: event.aborted ? "aborted" : "completed",
      });
      host.emitSessionUpdated(slot);
      break;
    }

    case "thinking_level_changed": {
      const model = slot.session.model;
      if (model) {
        host.emit({
          type: "model_changed",
          sessionId,
          provider: model.provider,
          modelId: model.id,
          thinkingLevel: event.level,
        });
        host.emitSessionUpdated(slot);
      }
      break;
    }

    default:
      break;
  }
}
