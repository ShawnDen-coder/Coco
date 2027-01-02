import { randomUUID } from "node:crypto";
import type { AgentSessionEvent, SessionInfo } from "@earendil-works/pi-coding-agent";
import { DEFAULT_SESSION_TITLE } from "../constants.js";
import type { ContextReceiptStore } from "../domain/context-receipts.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import {
  extractTextContent,
  extractToolResultMetadata,
  normalizeMessages,
  stripMessageMarkers,
  summarizeToolArgs,
} from "../messages.js";
import type {
  ActiveModel,
  ChatMessage,
  CocoEvent,
  QueuedMessage,
  SessionStatus,
  SessionSummary,
  ToolCallView,
  TurnAttention,
} from "../rpc/types.js";
import type { SessionMetaStore } from "../session-meta.js";
import { nowIso } from "../utils.js";
import { REPORT_BLOCKER } from "./blocker-tool.js";
import { UPDATE_STEPS } from "./steps-tool.js";
import type {
  CocoBridgeOptions,
  RawEventPayload,
  SessionSlot,
  TrackedQueuedMessage,
} from "./types.js";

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
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
    ...(item.uiAction ? { uiAction: item.uiAction } : {}),
    ...(item.quotes?.length ? { quotes: item.quotes } : {}),
    ...(item.model ? { model: item.model } : {}),
    ...(item.attachmentNames?.length ? { attachmentNames: item.attachmentNames } : {}),
  };
}

export function deriveSessionTitle(customTitle?: string, firstMessage?: string): string {
  const explicit = customTitle?.trim();
  if (explicit) return explicit;
  const cleaned = stripMessageMarkers(firstMessage ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return DEFAULT_SESSION_TITLE;
  return cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
}

export function getSlotActiveModel(slot: SessionSlot): ActiveModel | null {
  return slot.selection;
}

export function getPendingApprovals(slot: SessionSlot) {
  return [
    ...slot.approval.getPending(),
    ...Array.from(slot.pendingUiApprovals.values(), (item) => item.record),
  ];
}

export function buildSummaryFromSlot(slot: SessionSlot, meta: SessionMetaStore): SessionSummary {
  const entry = meta.get(slot.sessionId);
  return {
    sessionId: slot.sessionId,
    title: deriveSessionTitle(slot.customTitle, slot.firstMessage),
    customTitle: slot.customTitle,
    groupId: entry.groupId,
    cwd: slot.cwd,
    ...(entry.parentSessionId ? { parentSessionId: entry.parentSessionId } : {}),
    ...(entry.placement ? { placement: entry.placement } : {}),
    ...(entry.forkedFromSessionId ? { forkedFromSessionId: entry.forkedFromSessionId } : {}),
    status: slot.status,
    archived: Boolean(entry.archived),
    pinned: Boolean(entry.pinned),
    unread: Boolean(entry.unread),
    messageCount: slot.messageCount,
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
    model: getSlotActiveModel(slot),
    pendingApprovalCount: getPendingApprovals(slot).length,
    queuedCount: slot.queuedMessages.length,
    lastError: slot.lastError,
    lastTurnFailure: slot.lastTurnFailure ?? entry.lastTurnFailure,
    lastTurnAttention: slot.lastTurnAttention ?? entry.lastTurnAttention,
  };
}

export function buildSummaryFromDisk(info: SessionInfo, meta: SessionMetaStore): SessionSummary {
  const entry = meta.get(info.id);
  return {
    sessionId: info.id,
    title: deriveSessionTitle(info.name, info.firstMessage),
    customTitle: info.name,
    groupId: entry.groupId,
    cwd: info.cwd,
    ...(entry.parentSessionId ? { parentSessionId: entry.parentSessionId } : {}),
    ...(entry.placement ? { placement: entry.placement } : {}),
    ...(entry.forkedFromSessionId ? { forkedFromSessionId: entry.forkedFromSessionId } : {}),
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
    lastTurnAttention: entry.lastTurnAttention,
  };
}

type ReceiptSources = Pick<CocoBridgeOptions, "operations" | "pluginHost">;
export interface SessionEventHost extends ReceiptSources {
  meta: SessionMetaStore;
  providers: import("../providers.js").ProviderController;
  dataSnapshots?: DataSnapshotStore;
  contextReceipts?: ContextReceiptStore;
  emit(payload: RawEventPayload): CocoEvent;
  emitQueueUpdated(slot: SessionSlot): void;
  emitSessionUpdated(slot: SessionSlot): void;
  setSlotStatus(slot: SessionSlot, next: SessionStatus): void;
  clearStartTimer(slot: SessionSlot): void;
  resetSlotTurn(slot: SessionSlot): void;
  finishTitle(slot: SessionSlot, succeeded: boolean): void;
}

// A live run is rendered from deltas only. At settlement replace its optimistic
// rows with the same Pi entries used on reload, not a concatenated turn string.
type Entry = ReturnType<SessionSlot["sessionManager"]["getBranch"]>[number];
function project(entries: Entry[], sources: ReceiptSources) {
  return normalizeMessages(
    entries.flatMap((entry) =>
      entry.type === "message" ? [{ ...entry.message, id: entry.id }] : [],
    ),
    sources.operations,
    sources.pluginHost?.listOpenUIComponents(),
  );
}

function runEntries(slot: SessionSlot) {
  const entries: Entry[] = [];
  if (!slot.run) return entries;
  let entry = slot.sessionManager.getLeafEntry();
  while (entry && entry.id !== slot.run.previousLeaf) {
    entries.push(entry);
    entry = entry.parentId ? slot.sessionManager.getEntry(entry.parentId) : undefined;
  }
  return entries.reverse();
}

export function snapshotMessages(slot: SessionSlot, sources: ReceiptSources) {
  const active = new Set(runEntries(slot).map((entry) => entry.id));
  const history = slot.sessionManager
    .buildContextEntries()
    .filter((entry) => !active.has(entry.id));
  return project(history, sources).concat(slot.run?.users ?? []);
}

function deriveTurnAttention(activeTools: Map<string, ToolCallView>): TurnAttention | undefined {
  const tools = [...activeTools.values()];
  for (let i = tools.length - 1; i >= 0; i -= 1) {
    const tool = tools[i];
    if (tool?.toolName === UPDATE_STEPS && tool.steps?.length) {
      const failedStep = tool.steps.find((step) => step.status === "failed");
      if (failedStep) {
        return { kind: "blocked", message: `步骤失败：${failedStep.title}`, at: nowIso() };
      }
      break;
    }
  }
  const visible = tools.filter(
    (tool) => tool.toolName !== UPDATE_STEPS && tool.toolName !== REPORT_BLOCKER,
  );
  const lastVisible = visible.at(-1);
  if (lastVisible?.status === "error") {
    return { kind: "tool_error", message: `工具执行失败：${lastVisible.toolName}`, at: nowIso() };
  }
  return undefined;
}

function settleTurn(
  host: SessionEventHost,
  slot: SessionSlot,
  event: Extract<AgentSessionEvent, { type: "agent_settled" }>,
) {
  const { sessionId } = slot;
  host.clearStartTimer(slot);
  const finishedTurnId = slot.activeTurnId;
  const transcript = slot.run && {
    optimisticIds: slot.run.users.map((user) => user.id),
    messages: project(runEntries(slot), host),
  };
  const last = slot.session.messages.at(-1);
  // Pi can resolve prompt() with a terminal assistant error rather than rejecting.
  const failed = !event.aborted && last?.role === "assistant" && last.stopReason === "error";
  if (failed) {
    const message = host.providers.recordFailure(
      slot.selection,
      slot.lastProviderStatus,
      last.errorMessage,
    );
    slot.lastError = message;
    slot.lastTurnFailure = { reason: "prompt_failed", message, at: nowIso() };
    slot.lastTurnAttention = undefined;
  } else if (event.aborted) {
    slot.lastTurnAttention = undefined;
  } else {
    slot.lastTurnAttention = slot.activeTurnAttention ?? deriveTurnAttention(slot.activeTools);
  }
  host.resetSlotTurn(slot);
  slot.approval.denyAll("deny");
  slot.uiBridge?.denyAllPending();
  if (!event.aborted && !failed && slot.inFlightReceiptIds.length > 0 && host.contextReceipts) {
    host.contextReceipts.markConsumed(slot.inFlightReceiptIds);
  }
  slot.inFlightReceiptIds = [];
  slot.updatedAt = nowIso();
  slot.messageCount = slot.session.messages.length;
  slot.diskPath = slot.sessionManager.getSessionFile() ?? slot.diskPath;
  // The renderer marks the active session read only while its window is visible.
  host.meta.set(sessionId, {
    unread: true,
    inFlightTurn: undefined,
    lastTurnFailure: slot.lastTurnFailure,
    lastTurnAttention: slot.lastTurnAttention,
  });

  // Failed and aborted turns leave undelivered messages paused.
  if ((event.aborted || failed) && slot.queuedMessages.some((item) => !item.paused)) {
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
    transcript,
    stopReason: event.aborted ? "aborted" : failed ? "error" : "completed",
  });
  if (failed && slot.lastTurnFailure)
    host.emit({ type: "turn_failure", sessionId, failure: slot.lastTurnFailure });
  host.emit({ type: "turn_attention", sessionId, attention: slot.lastTurnAttention ?? null });
  host.emitSessionUpdated(slot);
  host.finishTitle(
    slot,
    !!finishedTurnId &&
      !event.aborted &&
      !failed &&
      last?.role === "assistant" &&
      last.stopReason === "stop",
  );
}

function finishTool(
  host: SessionEventHost,
  slot: SessionSlot,
  event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>,
) {
  const { sessionId } = slot;
  const summary = extractTextContent(event.result?.content ?? event.result).slice(
    0,
    MAX_TOOL_OUTPUT_LEN,
  );
  const rawDetails = (event.result as { details?: Record<string, unknown> } | undefined)?.details;
  const meta = extractToolResultMetadata(rawDetails);
  if (!meta.dataRef && rawDetails?.data !== undefined && host.dataSnapshots) {
    try {
      const { dataRef, hasMore } = host.dataSnapshots.put({
        sessionId,
        toolCallId: event.toolCallId,
        data: rawDetails.data,
      });
      meta.dataRef = dataRef;
      meta.hasMore = hasMore;
    } catch {
      // A missing snapshot must not prevent the terminal tool event.
    }
  }
  const toolView = slot.activeTools.get(event.toolCallId);
  if (toolView) {
    toolView.output = summary;
    toolView.status = event.isError ? "error" : "completed";
    toolView.durationMs = event.durationMs;
    Object.assign(toolView, meta);
  }
  host.emit({
    type: "tool_end",
    sessionId,
    turnId: slot.activeTurnId,
    toolCallId: event.toolCallId,
    isError: event.isError,
    resultSummary: summary,
    durationMs: event.durationMs,
    ...meta,
  });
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
      const run = slot.run ?? { previousLeaf: slot.sessionManager.getLeafId(), users: [] };
      host.resetSlotTurn(slot);
      slot.run = run;
      slot.activeTurnId = randomUUID();
      slot.lastProviderStatus = undefined;
      slot.lastError = undefined;
      slot.lastTurnFailure = undefined;
      slot.activeTurnAttention = undefined;
      slot.lastTurnAttention = undefined;
      slot.updatedAt = nowIso();
      host.meta.set(sessionId, {
        inFlightTurn: { startedAt: slot.updatedAt },
        lastTurnFailure: undefined,
        lastTurnAttention: undefined,
      });
      host.setSlotStatus(slot, "running");
      host.emit({ type: "turn_start", sessionId, turnId: slot.activeTurnId });
      host.emit({ type: "turn_failure", sessionId, failure: null });
      host.emit({ type: "turn_attention", sessionId, attention: null });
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
          if (delivered.hookContexts?.length) {
            slot.queuedContexts ??= [];
            slot.queuedContexts.push(...delivered.hookContexts);
          }
          const userMessage: ChatMessage = {
            id: delivered.id,
            role: "user",
            text: delivered.text,
            ...(delivered.uiAction ? { uiAction: delivered.uiAction } : {}),
            ...(delivered.quotes?.length ? { quotes: delivered.quotes } : {}),
            timestamp: nowIso(),
          };
          slot.updatedAt = userMessage.timestamp;
          slot.messageCount += 1;
          slot.run?.users.push(userMessage);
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
      // NOTE: Pi emits accumulated `partialResult` snapshots here; `outputDelta` is kept
      // for wire compatibility and carries the latest truncated snapshot (overwrite semantics).
      host.emit({
        type: "tool_update",
        sessionId,
        turnId: slot.activeTurnId,
        toolCallId: event.toolCallId,
        outputDelta: sliced,
      });
      break;
    }

    case "tool_execution_end":
      finishTool(host, slot, event);
      break;
    case "agent_settled":
      settleTurn(host, slot, event);
      break;

    // setModel can emit an intermediate thinking level. Only the bridge publishes
    // the final selection, after checking and binding the connection.
    default:
      break;
  }
}
