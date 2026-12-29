import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  type AgentSession,
  type AgentSessionEvent,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  type ModelRuntime,
  type SessionInfo,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { type ApprovalController, createApprovalController } from "./approval.js";
import type { Principal } from "./domain/auth.js";
import type { DataSnapshotStore } from "./domain/data-snapshots.js";
import { type DomainDb, nextServerEpoch, openDomainDb } from "./domain/storage/db.js";
import { AppError, toErrorMessage } from "./errors.js";
import { EventStream } from "./event-stream.js";
import {
  encodeUiActionMarker,
  extractTextContent,
  normalizeMessages,
  sanitizeAttachmentName,
  stripUiActionMarker,
  summarizeToolArgs,
} from "./messages.js";
import { ALLOWED_PROVIDER_ID } from "./providers.js";
import type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  CreateSessionInput,
  ModelInfo,
  QueuedMessage,
  SelectModelInput,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  ToolCallView,
  TurnFailure,
  UiActionMeta,
  WithdrawQueuedResult,
} from "./rpc/types.js";
import { SessionMetaStore } from "./session-meta.js";

const EVENT_BUFFER_LIMIT = 4000;
const CONTROL_BUFFER_LIMIT = 1000;
const REQUEST_ID_LIMIT = 200;
const DEFAULT_START_TIMEOUT_MS = 30_000;
const DEFAULT_SESSION_TITLE = "新对话";

type RawEventPayload = {
  [K in CocoEvent["type"]]: Omit<Extract<CocoEvent, { type: K }>, "seq" | "ts">;
}[CocoEvent["type"]];

interface TrackedQueuedMessage extends QueuedMessage {
  promptText: string;
}

interface SessionSlot {
  sessionId: string;
  session: AgentSession;
  sessionManager: SessionManager;
  approval: ApprovalController;
  unsubscribe: () => void;
  status: SessionStatus;
  activeTurnId: string;
  activeTurnText: string;
  activeTurnThinking: string;
  activeTools: Map<string, ToolCallView>;
  activeCapabilities: ClientCapabilities;
  seenRequests: Map<string, SendResult>;
  queuedMessages: TrackedQueuedMessage[];
  isMutatingQueue: boolean;
  startingSince?: string;
  startTimer?: NodeJS.Timeout;
  createdAt: string;
  updatedAt: string;
  customTitle?: string;
  firstMessage: string;
  messageCount: number;
  lastError?: string;
  lastTurnFailure?: TurnFailure;
  diskPath?: string;
}

export interface CocoBridgeOptions {
  workspaceDir: string;
  agentDir: string;
  sessionsDir: string;
  modelRuntime: ModelRuntime;
  approvalTimeoutMs: number;
  startTimeoutMs?: number;
  domainDb?: DomainDb;
  dataSnapshots?: DataSnapshotStore;
}

function isDeltaEventType(type: CocoEvent["type"]): boolean {
  return type === "text_delta" || type === "thinking_delta" || type === "tool_update";
}

function toQueuedDto(item: TrackedQueuedMessage): QueuedMessage {
  return {
    id: item.id,
    text: item.text,
    mode: item.mode,
    paused: item.paused,
    createdAt: item.createdAt,
    uiAction: item.uiAction,
  };
}

function deriveSessionTitle(customTitle?: string, firstMessage?: string): string {
  const explicit = customTitle?.trim();
  if (explicit) return explicit;
  const cleaned = stripUiActionMarker(firstMessage ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return DEFAULT_SESSION_TITLE;
  return cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
}

function getSlotActiveModel(slot: SessionSlot): ActiveModel | null {
  const model = slot.session?.model;
  if (!model) return null;
  return {
    provider: model.provider,
    modelId: model.id,
    thinkingLevel: slot.session.thinkingLevel,
  };
}

/**
 * Concurrent multi-session Web facade over Pi `AgentSession`s.
 * Delegates agent loop, storage, compaction, skills, queueing, and models to Pi.
 */
export class CocoBridge {
  private readonly options: CocoBridgeOptions;
  private readonly domainDb: DomainDb;
  private readonly ownsDomainDb: boolean;
  private readonly serverEpoch: number;
  private readonly meta: SessionMetaStore;
  private readonly events = new EventStream<CocoEvent>({
    limit: EVENT_BUFFER_LIMIT,
    createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
  });
  private readonly slots = new Map<string, SessionSlot>();
  private readonly loadingSlots = new Map<string, Promise<SessionSlot>>();
  private readonly deletingSessionIds = new Set<string>();
  private readonly controlEvents: CocoEvent[] = [];
  private readonly eventRingMeta: Array<{ seq: number; sessionId?: string; isDelta: boolean }> = [];
  private readonly evictedLastDeltaSeqBySession = new Map<string, number>();
  private disposed = false;
  private activeSessionId = "";

  private constructor(options: CocoBridgeOptions, domainDb: DomainDb, ownsDomainDb: boolean) {
    this.options = options;
    this.domainDb = domainDb;
    this.ownsDomainDb = ownsDomainDb;
    this.serverEpoch = nextServerEpoch(domainDb);
    this.meta = new SessionMetaStore(domainDb, options.sessionsDir);
  }

  static async create(options: CocoBridgeOptions): Promise<CocoBridge> {
    const ownsDomainDb = !options.domainDb;
    const domainDb =
      options.domainDb ??
      (await openDomainDb({
        dbPath: join(options.sessionsDir, "coco-state.sqlite"),
      }));
    const bridge = new CocoBridge(options, domainDb, ownsDomainDb);
    bridge.meta.importLegacyIfEmpty();

    // Mark any turn left in-flight by a previous process crash/restart as interrupted.
    // Never automatically replay side-effecting turns across restarts.
    const nowIso = new Date().toISOString();
    for (const [sessionId, entry] of bridge.meta.entries()) {
      if (entry.inFlightTurn) {
        bridge.meta.set(sessionId, {
          inFlightTurn: undefined,
          lastTurnFailure: {
            reason: "interrupted_by_restart",
            message: "上一轮因服务重启中断，未自动重放，请确认后继续。",
            at: nowIso,
          },
        });
      }
    }

    const diskSessions = await bridge.listDiskSessions();
    const sorted = [...diskSessions].sort((a, b) => b.modified.getTime() - a.modified.getTime());
    const initialInfo = sorted.find((s) => !bridge.meta.get(s.id).archived) ?? sorted[0];

    if (initialInfo) {
      const manager = SessionManager.open(initialInfo.path, options.sessionsDir);
      const slot = await bridge.mountSlot(manager, {
        createdAt: initialInfo.created.toISOString(),
        updatedAt: initialInfo.modified.toISOString(),
        firstMessage: initialInfo.firstMessage,
        customTitle: manager.getSessionName() ?? initialInfo.name,
        messageCount: initialInfo.messageCount,
        diskPath: initialInfo.path,
      });
      bridge.activeSessionId = slot.sessionId;
    } else {
      const manager = SessionManager.create(options.workspaceDir, options.sessionsDir);
      const slot = await bridge.mountSlot(manager);
      bridge.activeSessionId = slot.sessionId;
    }

    return bridge;
  }

  private async listDiskSessions(): Promise<SessionInfo[]> {
    try {
      return await SessionManager.list(this.options.workspaceDir, this.options.sessionsDir);
    } catch {
      return [];
    }
  }

  private createClientContextExtension(getSlot: () => SessionSlot | undefined): ExtensionFactory {
    const openuiSkillPath = join(this.options.agentDir, "skills", "openui", "SKILL.md");

    return (pi) => {
      pi.on("before_agent_start", async (event) => {
        const capabilities = getSlot()?.activeCapabilities ?? { genui: "none" };
        if (capabilities.genui === "openui" && existsSync(openuiSkillPath)) {
          return {
            systemPrompt: `${event.systemPrompt}\n\n[Client Capability] This client supports OpenUI rendering (\`\`\`openui fenced blocks). Use Markdown for normal prose and \`\`\`openui blocks only when structured UI adds clear value.`,
          };
        }
        return {
          systemPrompt: `${event.systemPrompt}\n\n[Client Capability] This client currently renders plain Markdown only. Do not output \`\`\`openui blocks.`,
        };
      });
    };
  }

  private async mountSlot(
    sessionManager: SessionManager,
    seed?: {
      createdAt?: string;
      updatedAt?: string;
      firstMessage?: string;
      customTitle?: string;
      messageCount?: number;
      diskPath?: string;
    },
  ): Promise<SessionSlot> {
    let slotRef: SessionSlot | undefined;

    const approval = createApprovalController({
      timeoutMs: this.options.approvalTimeoutMs,
      getActiveTurnId: () => slotRef?.activeTurnId || "pending",
      onRequired: (record) => {
        if (!slotRef) return;
        this.setSlotStatus(slotRef, "waiting_approval");
        this.emit({ type: "approval_required", sessionId: slotRef.sessionId, approval: record });
        this.emitSessionUpdated(slotRef);
      },
      onResolved: (approvalId, decision) => {
        if (!slotRef) return;
        this.emit({
          type: "approval_resolved",
          sessionId: slotRef.sessionId,
          approvalId,
          decision,
        });
        const pendingCount = slotRef.approval.getPending().length;
        if (pendingCount === 0 && slotRef.session?.isStreaming) {
          this.setSlotStatus(slotRef, "running");
        } else if (pendingCount === 0) {
          this.setSlotStatus(slotRef, "idle");
        }
        this.emitSessionUpdated(slotRef);
      },
    });

    const resourceLoader = new DefaultResourceLoader({
      cwd: this.options.workspaceDir,
      agentDir: this.options.agentDir,
      extensionFactories: [approval.extension, this.createClientContextExtension(() => slotRef)],
    });
    await resourceLoader.reload();

    const { session, modelFallbackMessage } = await createAgentSession({
      cwd: this.options.workspaceDir,
      agentDir: this.options.agentDir,
      modelRuntime: this.options.modelRuntime,
      resourceLoader,
      sessionManager,
    });

    if (modelFallbackMessage) {
      console.warn(`[coco] model notice: ${modelFallbackMessage}`);
    }

    const nowIso = new Date().toISOString();
    const slot: SessionSlot = {
      sessionId: session.sessionId,
      session,
      sessionManager,
      approval,
      unsubscribe: () => {},
      status: "idle",
      activeTurnId: "",
      activeTurnText: "",
      activeTurnThinking: "",
      activeTools: new Map(),
      activeCapabilities: { genui: "none" },
      seenRequests: new Map(),
      queuedMessages: [],
      isMutatingQueue: false,
      createdAt: seed?.createdAt ?? nowIso,
      updatedAt: seed?.updatedAt ?? nowIso,
      customTitle: seed?.customTitle ?? sessionManager.getSessionName(),
      firstMessage: seed?.firstMessage ?? "",
      messageCount: seed?.messageCount ?? session.messages.length,
      lastTurnFailure: this.meta.get(session.sessionId).lastTurnFailure,
      diskPath: seed?.diskPath ?? sessionManager.getSessionFile() ?? undefined,
    };
    slotRef = slot;
    slot.unsubscribe = session.subscribe((event) => this.handleSessionEvent(slot, event));
    this.slots.set(slot.sessionId, slot);
    return slot;
  }

  private emit(payload: RawEventPayload): CocoEvent {
    const event = this.events.emit((seq, ts) => ({ ...payload, seq, ts }) as CocoEvent);
    const isDelta = isDeltaEventType(event.type);
    if (!isDelta) {
      this.controlEvents.push(event);
      if (this.controlEvents.length > CONTROL_BUFFER_LIMIT) {
        this.controlEvents.shift();
      }
    }
    this.eventRingMeta.push({ seq: event.seq, sessionId: event.sessionId, isDelta });
    if (this.eventRingMeta.length > EVENT_BUFFER_LIMIT) {
      const evicted = this.eventRingMeta.shift();
      if (evicted?.isDelta && evicted.sessionId) {
        this.evictedLastDeltaSeqBySession.set(evicted.sessionId, evicted.seq);
      }
    }
    return event;
  }

  private emitQueueUpdated(slot: SessionSlot): void {
    this.emit({
      type: "queue_updated",
      sessionId: slot.sessionId,
      items: slot.queuedMessages.map(toQueuedDto),
    });
  }

  private clearStartTimer(slot: SessionSlot): void {
    if (slot.startTimer) {
      clearTimeout(slot.startTimer);
      slot.startTimer = undefined;
    }
    slot.startingSince = undefined;
  }

  private startPreStartWatchdog(slot: SessionSlot): void {
    this.clearStartTimer(slot);
    const timeoutMs = this.options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    const startedAt = new Date().toISOString();
    slot.startingSince = startedAt;
    const timer = setTimeout(() => {
      if (this.disposed || !slot.startingSince || slot.startingSince !== startedAt) return;
      slot.startTimer = undefined;
      slot.startingSince = undefined;
      const failure: TurnFailure = {
        reason: "start_timeout",
        message: `启动超时（${Math.round(timeoutMs / 1000)}s 内未收到响应），已自动停止。`,
        at: new Date().toISOString(),
      };
      this.resetSlotTurn(slot);
      slot.approval.denyAll("deny");
      slot.lastError = failure.message;
      slot.lastTurnFailure = failure;
      this.meta.set(slot.sessionId, { inFlightTurn: undefined, lastTurnFailure: failure });
      void slot.session.abort().catch(() => {});
      this.setSlotStatus(slot, "idle");
      this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure });
      this.emit({
        type: "error",
        sessionId: slot.sessionId,
        code: "start_timeout",
        message: failure.message,
      });
      this.emitSessionUpdated(slot);
    }, timeoutMs);
    timer.unref?.();
    slot.startTimer = timer;
  }

  private buildSummaryFromSlot(slot: SessionSlot): SessionSummary {
    const meta = this.meta.get(slot.sessionId);
    return {
      sessionId: slot.sessionId,
      title: deriveSessionTitle(slot.customTitle, slot.firstMessage),
      customTitle: slot.customTitle,
      groupId: meta.groupId,
      status: slot.status,
      archived: Boolean(meta.archived),
      pinned: Boolean(meta.pinned),
      unread: Boolean(meta.unread),
      messageCount: slot.messageCount,
      createdAt: slot.createdAt,
      updatedAt: slot.updatedAt,
      model: getSlotActiveModel(slot),
      pendingApprovalCount: slot.approval.getPending().length,
      queuedCount: slot.queuedMessages.length,
      lastError: slot.lastError,
      lastTurnFailure: slot.lastTurnFailure ?? meta.lastTurnFailure,
    };
  }

  private buildSummaryFromDisk(info: SessionInfo): SessionSummary {
    const meta = this.meta.get(info.id);
    return {
      sessionId: info.id,
      title: deriveSessionTitle(info.name, info.firstMessage),
      customTitle: info.name,
      groupId: meta.groupId,
      status: "idle",
      archived: Boolean(meta.archived),
      pinned: Boolean(meta.pinned),
      unread: Boolean(meta.unread),
      messageCount: info.messageCount,
      createdAt: info.created.toISOString(),
      updatedAt: info.modified.toISOString(),
      model: null,
      pendingApprovalCount: 0,
      queuedCount: 0,
      lastTurnFailure: meta.lastTurnFailure,
    };
  }

  private emitSessionUpdated(slot: SessionSlot): void {
    this.emit({
      type: "session_updated",
      sessionId: slot.sessionId,
      session: this.buildSummaryFromSlot(slot),
    });
  }

  private setSlotStatus(slot: SessionSlot, next: SessionStatus): void {
    if (slot.status === next) return;
    slot.status = next;
    this.emit({ type: "session_status", sessionId: slot.sessionId, status: next });
  }

  private resetSlotTurn(slot: SessionSlot): void {
    slot.activeTurnId = "";
    slot.activeTurnText = "";
    slot.activeTurnThinking = "";
    slot.activeTools.clear();
  }

  private handleSessionEvent(slot: SessionSlot, event: AgentSessionEvent): void {
    const sessionId = slot.sessionId;
    switch (event.type) {
      case "agent_start": {
        this.clearStartTimer(slot);
        this.resetSlotTurn(slot);
        slot.activeTurnId = randomUUID();
        slot.lastError = undefined;
        slot.lastTurnFailure = undefined;
        slot.updatedAt = new Date().toISOString();
        this.meta.set(sessionId, {
          inFlightTurn: { startedAt: slot.updatedAt },
          lastTurnFailure: undefined,
        });
        this.setSlotStatus(slot, "running");
        this.emit({ type: "turn_start", sessionId, turnId: slot.activeTurnId });
        this.emit({ type: "turn_failure", sessionId, failure: null });
        this.emitSessionUpdated(slot);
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
              timestamp: new Date().toISOString(),
            };
            slot.updatedAt = userMessage.timestamp;
            slot.messageCount += 1;
            this.emit({ type: "user_message", sessionId, message: userMessage });
            this.emitQueueUpdated(slot);
            this.emitSessionUpdated(slot);
          }
        }
        break;
      }

      case "message_update": {
        this.clearStartTimer(slot);
        const sub = event.assistantMessageEvent;
        if (sub.type === "text_delta") {
          slot.activeTurnText += sub.delta;
          this.emit({ type: "text_delta", sessionId, turnId: slot.activeTurnId, delta: sub.delta });
        } else if (sub.type === "thinking_delta") {
          slot.activeTurnThinking += sub.delta;
          this.emit({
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
        this.emit({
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
        const toolView = slot.activeTools.get(event.toolCallId);
        if (toolView) toolView.output = delta.slice(0, 4000);
        this.emit({
          type: "tool_update",
          sessionId,
          turnId: slot.activeTurnId,
          toolCallId: event.toolCallId,
          outputDelta: delta.slice(0, 4000),
        });
        break;
      }

      case "tool_execution_end": {
        const summary = extractTextContent(event.result?.content ?? event.result).slice(0, 4000);
        const rawDetails = (event.result as { details?: Record<string, unknown> } | undefined)
          ?.details;
        let dataRef: string | undefined;
        let hasMore: boolean | undefined;
        let outcome: "confirmed" | "rejected" | "unknown" | undefined;
        let recoveryHint: string | undefined;
        if (rawDetails && typeof rawDetails === "object") {
          if (
            rawDetails.outcome === "confirmed" ||
            rawDetails.outcome === "rejected" ||
            rawDetails.outcome === "unknown"
          ) {
            outcome = rawDetails.outcome;
          }
          if (typeof rawDetails.recoveryHint === "string") {
            recoveryHint = rawDetails.recoveryHint.slice(0, 500);
          }
          if (rawDetails.data !== undefined && this.options.dataSnapshots) {
            try {
              const snap = this.options.dataSnapshots.put({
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
        }
        this.emit({
          type: "tool_end",
          sessionId,
          turnId: slot.activeTurnId,
          toolCallId: event.toolCallId,
          isError: event.isError,
          resultSummary: summary,
          durationMs: event.durationMs,
        });
        break;
      }

      case "agent_settled": {
        this.clearStartTimer(slot);
        const finishedTurnId = slot.activeTurnId;
        this.resetSlotTurn(slot);
        slot.approval.denyAll("deny");
        slot.updatedAt = new Date().toISOString();
        slot.messageCount = slot.session.messages.length;
        slot.diskPath = slot.sessionManager.getSessionFile() ?? slot.diskPath;
        // Always mark unread on completion; viewing clients explicitly call markRead
        // so server state stays accurate across multiple tabs and devices.
        this.meta.set(sessionId, { unread: true, inFlightTurn: undefined });

        // Preserve any undelivered queued messages as paused drafts when a turn ends aborted.
        if (event.aborted && slot.queuedMessages.some((item) => !item.paused)) {
          for (const item of slot.queuedMessages) {
            item.paused = true;
          }
          this.emitQueueUpdated(slot);
        }

        this.setSlotStatus(slot, "idle");
        this.emit({
          type: "turn_end",
          sessionId,
          turnId: finishedTurnId,
          stopReason: event.aborted ? "aborted" : "completed",
        });
        this.emitSessionUpdated(slot);
        break;
      }

      case "thinking_level_changed": {
        const model = slot.session.model;
        if (model) {
          this.emit({
            type: "model_changed",
            sessionId,
            provider: model.provider,
            modelId: model.id,
            thinkingLevel: event.level,
          });
          this.emitSessionUpdated(slot);
        }
        break;
      }

      default:
        break;
    }
  }

  private getActiveSlot(): SessionSlot {
    const slot = this.slots.get(this.activeSessionId);
    if (!slot) {
      throw new AppError("INTERNAL", "No active session available");
    }
    return slot;
  }

  private async ensureSlot(sessionId?: string): Promise<SessionSlot> {
    if (!sessionId) return this.getActiveSlot();
    const existing = this.slots.get(sessionId);
    if (existing) return existing;

    const inFlight = this.loadingSlots.get(sessionId);
    if (inFlight) return inFlight;

    const loadPromise = (async () => {
      const diskSessions = await this.listDiskSessions();
      const found = diskSessions.find((s) => s.id === sessionId);
      if (!found) {
        throw new AppError("NOT_FOUND", `Session not found: ${sessionId}`);
      }
      const manager = SessionManager.open(found.path, this.options.sessionsDir);
      const slot = await this.mountSlot(manager, {
        createdAt: found.created.toISOString(),
        updatedAt: found.modified.toISOString(),
        firstMessage: found.firstMessage,
        customTitle: manager.getSessionName() ?? found.name,
        messageCount: found.messageCount,
        diskPath: found.path,
      });
      if (this.deletingSessionIds.has(sessionId)) {
        slot.approval.denyAll("deny");
        slot.unsubscribe();
        slot.session.dispose();
        this.slots.delete(slot.sessionId);
        throw new AppError("NOT_FOUND", `Session deleted: ${sessionId}`);
      }
      return slot;
    })();

    this.loadingSlots.set(sessionId, loadPromise);
    try {
      return await loadPromise;
    } finally {
      if (this.loadingSlots.get(sessionId) === loadPromise) {
        this.loadingSlots.delete(sessionId);
      }
    }
  }

  getStatus(): SessionStatus {
    let anyRunning = false;
    for (const slot of this.slots.values()) {
      if (slot.status === "waiting_approval") return "waiting_approval";
      if (slot.status === "running") anyRunning = true;
    }
    return anyRunning ? "running" : "idle";
  }

  getSnapshot(sessionId?: string): CocoSnapshot {
    const slot = sessionId ? this.slots.get(sessionId) : this.getActiveSlot();
    if (!slot) {
      throw new AppError("NOT_FOUND", `Session not loaded: ${sessionId}`);
    }
    return {
      sessionId: slot.sessionId,
      title: deriveSessionTitle(slot.customTitle, slot.firstMessage),
      status: slot.status,
      messages: normalizeMessages(slot.session.messages),
      activeTurnId: slot.activeTurnId || undefined,
      activeTurnText: slot.activeTurnText,
      activeTurnThinking: slot.activeTurnThinking,
      activeTools: [...slot.activeTools.values()],
      pendingApprovals: slot.approval.getPending(),
      queuedMessages: slot.queuedMessages.map(toQueuedDto),
      startingSince: slot.startingSince,
      lastTurnFailure: slot.lastTurnFailure ?? this.meta.get(slot.sessionId).lastTurnFailure,
      activeModel: getSlotActiveModel(slot),
      serverEpoch: this.serverEpoch,
      lastSeq: this.events.lastSeq,
    };
  }

  async listSessions(): Promise<SessionSummary[]> {
    const diskSessions = await this.listDiskSessions();
    const summaries = new Map<string, SessionSummary>();

    for (const info of diskSessions) {
      summaries.set(info.id, this.buildSummaryFromDisk(info));
    }
    for (const slot of this.slots.values()) {
      summaries.set(slot.sessionId, this.buildSummaryFromSlot(slot));
    }

    return [...summaries.values()].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  private async createSessionSlot(
    input?: CreateSessionInput,
    ownerActorId?: string,
  ): Promise<{
    slot: SessionSlot;
    summary: SessionSummary;
  }> {
    const prevSlot = this.slots.get(this.activeSessionId);
    const prevModel = prevSlot?.session.model;
    const prevThinking = prevSlot?.session.thinkingLevel;

    const manager = SessionManager.create(this.options.workspaceDir, this.options.sessionsDir);
    const customTitle = input?.title?.trim() || undefined;
    if (customTitle) {
      manager.appendSessionInfo(customTitle);
    }

    const slot = await this.mountSlot(manager, { customTitle });
    if (input?.groupId || ownerActorId) {
      this.meta.set(slot.sessionId, {
        ...(input?.groupId ? { groupId: input.groupId } : {}),
        ...(ownerActorId ? { ownerActorId } : {}),
      });
    }

    if (
      prevModel &&
      prevModel.provider === ALLOWED_PROVIDER_ID &&
      this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID)
    ) {
      await slot.session.setModel(prevModel);
      if (prevThinking) {
        slot.session.setThinkingLevel(prevThinking);
      }
    }

    this.activeSessionId = slot.sessionId;
    return { slot, summary: this.buildSummaryFromSlot(slot) };
  }

  async createSession(
    input?: CreateSessionInput,
    actor?: Principal,
  ): Promise<{
    sessionId: string;
    session: SessionSummary;
  }> {
    const { slot, summary } = await this.createSessionSlot(input, actor?.actorId);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return { sessionId: slot.sessionId, session: summary };
  }

  async selectSession(sessionId: string): Promise<CocoSnapshot> {
    const slot = await this.ensureSlot(sessionId);
    this.activeSessionId = slot.sessionId;
    if (this.meta.get(slot.sessionId).unread) {
      this.meta.set(slot.sessionId, { unread: false });
      this.emitSessionUpdated(slot);
    }
    return this.getSnapshot(slot.sessionId);
  }

  async markSessionRead(sessionId: string): Promise<{ ok: true }> {
    const slot = this.slots.get(sessionId);
    if (this.meta.get(sessionId).unread) {
      this.meta.set(sessionId, { unread: false });
      if (slot) {
        this.emitSessionUpdated(slot);
      }
    }
    return { ok: true };
  }

  async renameSession(sessionId: string, title: string): Promise<SessionSummary> {
    const trimmed = title.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "Session title cannot be empty");
    }
    const slot = await this.ensureSlot(sessionId);
    slot.sessionManager.appendSessionInfo(trimmed);
    slot.customTitle = trimmed;
    slot.updatedAt = new Date().toISOString();
    const summary = this.buildSummaryFromSlot(slot);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async archiveSession(sessionId: string, archived: boolean): Promise<SessionSummary> {
    const slot = await this.ensureSlot(sessionId);
    this.meta.set(slot.sessionId, { archived, unread: archived ? false : undefined });
    const summary = this.buildSummaryFromSlot(slot);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async pinSession(sessionId: string, pinned: boolean): Promise<SessionSummary> {
    const slot = await this.ensureSlot(sessionId);
    this.meta.set(slot.sessionId, { pinned });
    const summary = this.buildSummaryFromSlot(slot);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async deleteSession(sessionId: string): Promise<{ ok: true; nextSessionId: string }> {
    this.deletingSessionIds.add(sessionId);
    try {
      const loading = this.loadingSlots.get(sessionId);
      if (loading) {
        await loading.catch(() => {});
      }

      const slot = this.slots.get(sessionId);
      const diskSessions = await this.listDiskSessions();
      const diskInfo = diskSessions.find((s) => s.id === sessionId);

      if (!slot && !diskInfo) {
        throw new AppError("NOT_FOUND", `Session not found: ${sessionId}`);
      }

      const filePath = diskInfo?.path ?? slot?.diskPath;
      if (slot) {
        this.clearStartTimer(slot);
        slot.approval.denyAll("deny");
        if (slot.session.isStreaming) {
          await slot.session.abort();
        }
        slot.unsubscribe();
        slot.session.dispose();
        this.slots.delete(sessionId);
      }

      if (filePath && existsSync(filePath)) {
        await unlink(filePath).catch(() => {});
      }
      this.meta.delete(sessionId);

      this.emit({ type: "session_deleted", sessionId });

      if (this.activeSessionId === sessionId) {
        const remaining = (await this.listSessions()).filter((s) => !s.archived);
        if (remaining[0]) {
          const nextSlot = await this.ensureSlot(remaining[0].sessionId);
          this.activeSessionId = nextSlot.sessionId;
        } else {
          const created = await this.createSession();
          this.activeSessionId = created.sessionId;
        }
      }

      return { ok: true, nextSessionId: this.activeSessionId };
    } finally {
      this.deletingSessionIds.delete(sessionId);
    }
  }

  private getCachedRequest(slot: SessionSlot, id?: string): SendResult | undefined {
    if (!id) return undefined;
    return slot.seenRequests.get(id);
  }

  private cacheRequest(slot: SessionSlot, id: string | undefined, result: SendResult): void {
    if (!id) return;
    slot.seenRequests.set(id, result);
    if (slot.seenRequests.size > REQUEST_ID_LIMIT) {
      const oldest = slot.seenRequests.keys().next().value;
      if (oldest) slot.seenRequests.delete(oldest);
    }
  }

  private pauseSessionQueue(slot: SessionSlot): void {
    slot.isMutatingQueue = true;
    let cleared: { steering: string[]; followUp: string[] } = { steering: [], followUp: [] };
    try {
      cleared = slot.session.clearQueue();
    } finally {
      slot.isMutatingQueue = false;
    }

    const trackedPrompts = new Set(slot.queuedMessages.map((item) => item.promptText));
    for (const item of slot.queuedMessages) {
      item.paused = true;
    }

    const nowIso = new Date().toISOString();
    for (const promptText of cleared.steering) {
      if (trackedPrompts.has(promptText)) continue;
      slot.queuedMessages.push({
        id: randomUUID(),
        text: stripUiActionMarker(promptText),
        promptText,
        mode: "steer",
        paused: true,
        createdAt: nowIso,
      });
      trackedPrompts.add(promptText);
    }
    for (const promptText of cleared.followUp) {
      if (trackedPrompts.has(promptText)) continue;
      slot.queuedMessages.push({
        id: randomUUID(),
        text: stripUiActionMarker(promptText),
        promptText,
        mode: "follow_up",
        paused: true,
        createdAt: nowIso,
      });
      trackedPrompts.add(promptText);
    }

    if (
      slot.queuedMessages.length > 0 ||
      cleared.steering.length > 0 ||
      cleared.followUp.length > 0
    ) {
      this.emitQueueUpdated(slot);
      this.emitSessionUpdated(slot);
    }
  }

  private startIdlePrompt(slot: SessionSlot, promptText: string, userMessage: ChatMessage): void {
    slot.lastError = undefined;
    slot.lastTurnFailure = undefined;
    this.meta.set(slot.sessionId, {
      inFlightTurn: { startedAt: userMessage.timestamp },
      lastTurnFailure: undefined,
    });
    this.emit({ type: "user_message", sessionId: slot.sessionId, message: userMessage });
    this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure: null });
    this.setSlotStatus(slot, "running");
    this.startPreStartWatchdog(slot);
    this.emitSessionUpdated(slot);

    void slot.session.prompt(promptText).catch((err: unknown) => {
      this.clearStartTimer(slot);
      if (this.disposed) return;
      const message = toErrorMessage(err);
      const failure: TurnFailure = {
        reason: "prompt_failed",
        message,
        at: new Date().toISOString(),
      };
      this.resetSlotTurn(slot);
      slot.approval.denyAll("deny");
      slot.lastError = message;
      slot.lastTurnFailure = failure;
      this.meta.set(slot.sessionId, { inFlightTurn: undefined, lastTurnFailure: failure });
      this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure });
      this.emit({ type: "error", sessionId: slot.sessionId, code: "prompt_failed", message });
      this.setSlotStatus(slot, "idle");
      this.emitSessionUpdated(slot);
    });
  }

  async send(input: SendInput, uiAction?: UiActionMeta): Promise<SendResult> {
    const slot = await this.ensureSlot(input.sessionId);
    const cached = this.getCachedRequest(slot, input.clientRequestId);
    if (cached) {
      return cached;
    }

    slot.activeCapabilities = input.capabilities;

    const cleanText = uiAction ? input.text : stripUiActionMarker(input.text);
    const attachmentNote =
      input.attachments && input.attachments.length > 0
        ? `\n\n[Attachments]\n${input.attachments.map((a) => `- ${sanitizeAttachmentName(a.name)} (${a.path})`).join("\n")}`
        : "";
    const marker = uiAction ? encodeUiActionMarker(uiAction) : "";
    const promptText = `${marker}${cleanText}${attachmentNote}`;
    const nowIso = new Date().toISOString();

    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      text: `${cleanText}${attachmentNote}`,
      uiAction,
      timestamp: nowIso,
    };

    if (!slot.firstMessage && !uiAction) {
      slot.firstMessage = cleanText;
    }
    slot.updatedAt = nowIso;
    slot.lastError = undefined;
    if (this.meta.get(slot.sessionId).archived) {
      this.meta.set(slot.sessionId, { archived: false });
    }

    if (slot.session.isStreaming) {
      if (input.mode === "interrupt") {
        // Pause earlier queued items first so nothing is lost if abort fails, then run this prompt.
        this.pauseSessionQueue(slot);
        slot.approval.denyAll("deny");
        await slot.session.abort();
        slot.messageCount += 1;
        this.startIdlePrompt(slot, promptText, userMessage);
        const result: SendResult = { accepted: true, dispatch: "interrupt_requested" };
        this.cacheRequest(slot, input.clientRequestId, result);
        return result;
      }

      const mode = input.mode === "follow_up" ? "follow_up" : "steer";
      const queuedItem: TrackedQueuedMessage = {
        id: userMessage.id,
        text: userMessage.text,
        promptText,
        mode,
        paused: false,
        createdAt: nowIso,
        uiAction,
      };
      slot.queuedMessages.push(queuedItem);

      slot.isMutatingQueue = true;
      try {
        if (mode === "follow_up") {
          await slot.session.followUp(promptText);
        } else {
          await slot.session.steer(promptText);
        }
      } catch (err) {
        slot.queuedMessages = slot.queuedMessages.filter((item) => item.id !== queuedItem.id);
        throw err;
      } finally {
        slot.isMutatingQueue = false;
      }

      this.emitQueueUpdated(slot);
      this.emitSessionUpdated(slot);
      const result: SendResult = {
        accepted: true,
        dispatch: mode === "follow_up" ? "queued" : "steered",
        queuedItemId: queuedItem.id,
      };
      this.cacheRequest(slot, input.clientRequestId, result);
      return result;
    }

    slot.messageCount += 1;
    this.startIdlePrompt(slot, promptText, userMessage);
    const result: SendResult = { accepted: true, dispatch: "started" };
    this.cacheRequest(slot, input.clientRequestId, result);
    return result;
  }

  async withdrawQueued(
    sessionId: string | undefined,
    itemId: string,
  ): Promise<WithdrawQueuedResult> {
    const slot = await this.ensureSlot(sessionId);
    const idx = slot.queuedMessages.findIndex((item) => item.id === itemId);
    if (idx === -1) {
      return { ok: false, outcome: "not_found" };
    }
    const target = slot.queuedMessages[idx];
    if (!target) {
      return { ok: false, outcome: "not_found" };
    }

    if (target.paused || !slot.session.isStreaming) {
      slot.queuedMessages.splice(idx, 1);
      this.emitQueueUpdated(slot);
      this.emitSessionUpdated(slot);
      return { ok: true, outcome: "withdrawn", item: toQueuedDto(target) };
    }

    // Withdraw from Pi's live queue while preserving FIFO order for all remaining items.
    slot.isMutatingQueue = true;
    try {
      const cleared = slot.session.clearQueue();
      const bucket = target.mode === "steer" ? cleared.steering : cleared.followUp;
      const bucketIdx = bucket.indexOf(target.promptText);
      const removed = bucketIdx !== -1;
      if (removed) {
        bucket.splice(bucketIdx, 1);
        slot.queuedMessages.splice(idx, 1);
      }

      for (const p of cleared.steering) {
        await slot.session.steer(p);
      }
      for (const p of cleared.followUp) {
        await slot.session.followUp(p);
      }

      if (!removed) {
        return { ok: false, outcome: "already_started" };
      }

      this.emitQueueUpdated(slot);
      this.emitSessionUpdated(slot);
      return { ok: true, outcome: "withdrawn", item: toQueuedDto(target) };
    } finally {
      slot.isMutatingQueue = false;
    }
  }

  async dispatchQueued(
    sessionId: string | undefined,
    itemId: string,
    mode: "auto" | "interrupt",
    capabilities: ClientCapabilities,
  ): Promise<SendResult> {
    const withdrawn = await this.withdrawQueued(sessionId, itemId);
    if (!withdrawn.ok || !withdrawn.item) {
      throw new AppError(
        "CONFLICT",
        withdrawn.outcome === "already_started" ? "该消息已开始执行" : "队列中未找到该消息",
      );
    }
    const targetMode =
      mode === "interrupt"
        ? "interrupt"
        : withdrawn.item.mode === "follow_up"
          ? "follow_up"
          : "auto";
    return this.send(
      {
        sessionId,
        text: withdrawn.item.text,
        mode: targetMode,
        capabilities,
        clientRequestId: `queued:${itemId}:${randomUUID()}`,
      },
      withdrawn.item.uiAction,
    );
  }

  async submitAction(input: ActionInput, _actor?: Principal): Promise<ActionResult> {
    if (input.kind === "approval") {
      if (!input.sessionId) {
        throw new AppError("BAD_REQUEST", "sessionId is required for approval actions");
      }
      const slot = this.slots.get(input.sessionId);
      if (!slot) return { ok: false };
      const ok = slot.approval.resolve(input.id, input.payload.decision);
      return { ok, dispatch: ok ? "resolved" : undefined };
    }

    const uiAction: UiActionMeta = {
      id: input.id,
      actionType: input.payload.actionType,
      label: input.payload.label,
      params: input.payload.params,
      formState: input.payload.formState,
    };

    const summaryLines = [
      `[UI Action: ${input.payload.label ?? input.payload.actionType}]`,
      input.payload.params ? `params: ${JSON.stringify(input.payload.params)}` : "",
      input.payload.formState ? `formState: ${JSON.stringify(input.payload.formState)}` : "",
    ].filter(Boolean);

    const res = await this.send(
      {
        sessionId: input.sessionId,
        text: summaryLines.join("\n"),
        mode: "auto",
        capabilities: input.capabilities,
        clientRequestId: `ui:${input.id}`,
      },
      uiAction,
    );

    return { ok: res.accepted || res.dispatch === "duplicate", dispatch: res.dispatch };
  }

  async stop(sessionId?: string): Promise<void> {
    const slot = sessionId ? this.slots.get(sessionId) : this.getActiveSlot();
    if (!slot) return;
    const wasStreaming = slot.session.isStreaming;
    this.clearStartTimer(slot);
    this.pauseSessionQueue(slot);
    slot.approval.denyAll("deny");
    await slot.session.abort();
    if (!wasStreaming) {
      this.meta.set(slot.sessionId, { inFlightTurn: undefined });
      this.setSlotStatus(slot, "idle");
      this.emitSessionUpdated(slot);
    }
  }

  async reset(actor?: Principal): Promise<{ sessionId: string }> {
    const { slot } = await this.createSessionSlot(undefined, actor?.actorId);
    this.emit({ type: "session_reset", sessionId: slot.sessionId });
    return { sessionId: slot.sessionId };
  }

  async syncModelAfterAuthChange(providerId: string): Promise<void> {
    if (providerId !== ALLOWED_PROVIDER_ID) return;
    if (!this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID)) return;
    const candidate = this.options.modelRuntime.getModels(ALLOWED_PROVIDER_ID)[0];
    if (!candidate) return;

    for (const slot of this.slots.values()) {
      const current = slot.session.model;
      if (current && current.provider === ALLOWED_PROVIDER_ID) continue;
      await slot.session.setModel(candidate);
      this.emit({
        type: "model_changed",
        sessionId: slot.sessionId,
        provider: candidate.provider,
        modelId: candidate.id,
        thinkingLevel: slot.session.thinkingLevel,
      });
      this.emitSessionUpdated(slot);
    }
  }

  listModels(): ModelInfo[] {
    const configured = this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID);
    return this.options.modelRuntime
      .getModels(ALLOWED_PROVIDER_ID)
      .map((model) => ({
        provider: model.provider,
        modelId: model.id,
        label: model.name || `${model.provider}/${model.id}`,
        configured,
        supportsThinking: Boolean(model.reasoning),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async selectModel(input: SelectModelInput): Promise<ActiveModel> {
    if (input.provider !== ALLOWED_PROVIDER_ID) {
      throw new AppError("BAD_REQUEST", `Only the ${ALLOWED_PROVIDER_ID} provider is supported`);
    }
    const model = this.options.modelRuntime
      .getModels(ALLOWED_PROVIDER_ID)
      .find((m) => m.id === input.modelId);
    if (!model) {
      throw new AppError("NOT_FOUND", `Model not found: ${input.provider}/${input.modelId}`);
    }

    const slot = await this.ensureSlot(input.sessionId);
    await slot.session.setModel(model);
    if (input.thinkingLevel) {
      slot.session.setThinkingLevel(input.thinkingLevel);
    }

    const active: ActiveModel = {
      provider: model.provider,
      modelId: model.id,
      thinkingLevel: slot.session.thinkingLevel,
    };
    this.emit({
      type: "model_changed",
      sessionId: slot.sessionId,
      provider: active.provider,
      modelId: active.modelId,
      thinkingLevel: active.thinkingLevel,
    });
    this.emitSessionUpdated(slot);
    return active;
  }

  async *subscribe(
    afterSeq: number | undefined,
    signal?: AbortSignal,
    focusSessionId?: string,
  ): AsyncGenerator<CocoEvent> {
    if (afterSeq !== undefined && focusSessionId) {
      const oldestEventSeq = this.eventRingMeta[0]?.seq ?? this.events.lastSeq + 1;
      const oldestControlSeq = this.controlEvents[0]?.seq ?? this.events.lastSeq + 1;
      const evictedFocusDelta = this.evictedLastDeltaSeqBySession.get(focusSessionId) ?? 0;

      if (
        afterSeq < oldestEventSeq - 1 &&
        afterSeq >= evictedFocusDelta &&
        afterSeq >= oldestControlSeq - 1
      ) {
        // Only background-session streaming deltas were evicted from the main ring buffer.
        // Replay missed control events, then attach cleanly at the surviving tail.
        for (const ev of this.controlEvents) {
          if (ev.seq > afterSeq && ev.seq < oldestEventSeq) {
            yield ev;
          }
        }
        yield* this.events.subscribe(oldestEventSeq - 1, signal);
        return;
      }
    }
    yield* this.events.subscribe(afterSeq, signal);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const slot of this.slots.values()) {
      this.clearStartTimer(slot);
      slot.approval.denyAll("deny");
      slot.unsubscribe();
      slot.session.dispose();
    }
    this.slots.clear();
    await this.meta.flush();
    if (this.ownsDomainDb) {
      this.domainDb.close();
    }
    await this.options.modelRuntime.dispose();
  }
}
