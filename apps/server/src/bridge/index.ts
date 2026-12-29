import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  type SessionInfo,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { createApprovalController } from "../approval.js";
import {
  CONTROL_BUFFER_LIMIT,
  DEFAULT_START_TIMEOUT_MS,
  EVENT_BUFFER_LIMIT,
} from "../constants.js";
import type { PersistentApprovalRecord } from "../domain/approvals.js";
import { hasRole, type Principal } from "../domain/auth.js";
import { formatContextReceiptsBlock } from "../domain/context-receipts.js";
import { createHeadlessUiBridge, type HeadlessUiBridge } from "../domain/pi-ui-bridge.js";
import { type DomainDb, nextServerEpoch, openDomainDb } from "../domain/storage/db.js";
import { AppError, toErrorMessage } from "../errors.js";
import { EventStream } from "../event-stream.js";
import { formatCoreOpenUIPrompt } from "../genui/catalog.js";
import { logWarn } from "../logger.js";
import {
  encodeUiActionMarker,
  normalizeMessages,
  sanitizeAttachmentName,
  stripUiActionMarker,
} from "../messages.js";
import { ALLOWED_PROVIDER_ID } from "../providers.js";
import type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  CreateSessionInput,
  ModelInfo,
  SelectModelInput,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  TurnFailure,
  UiActionMeta,
  UiActionStateDto,
  WithdrawQueuedResult,
} from "../rpc/types.js";
import { SessionMetaStore } from "../session-meta.js";
import { nowIso } from "../utils.js";
import {
  buildSummaryFromDisk,
  buildSummaryFromSlot,
  deriveSessionTitle,
  getSlotActiveModel,
  handlePiSessionEvent,
  isDeltaEventType,
  toQueuedDto,
} from "./event-mapper.js";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "./plugin-tools.js";
import {
  cacheRequest,
  getCachedRequest,
  pauseSessionQueue,
  withdrawSlotQueued,
  withQueueLock,
} from "./queue.js";
import type {
  CocoBridgeOptions,
  RawEventPayload,
  SessionSlot,
  TrackedQueuedMessage,
} from "./types.js";

export type { CocoBridgeOptions } from "./types.js";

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
  private readonly cachedOpenUiSkillNote: string;
  private disposed = false;
  private activeSessionId = "";

  private constructor(options: CocoBridgeOptions, domainDb: DomainDb, ownsDomainDb: boolean) {
    this.options = options;
    this.domainDb = domainDb;
    this.ownsDomainDb = ownsDomainDb;
    this.serverEpoch = nextServerEpoch(domainDb);
    this.meta = new SessionMetaStore(domainDb, options.sessionsDir);
    const openuiSkillPath = join(options.agentDir, "skills", "openui", "SKILL.md");
    this.cachedOpenUiSkillNote = existsSync(openuiSkillPath)
      ? `\n${readFileSync(openuiSkillPath, "utf8").slice(0, 2000)}`
      : "";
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
    const ts = nowIso();
    for (const [sessionId, entry] of bridge.meta.entries()) {
      if (entry.inFlightTurn) {
        bridge.meta.set(sessionId, {
          inFlightTurn: undefined,
          lastTurnFailure: {
            reason: "interrupted_by_restart",
            message: "上一轮因服务重启中断，未自动重放，请确认后继续。",
            at: ts,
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
    return (pi) => {
      pi.on("before_agent_start", async (event) => {
        const slot = getSlot();
        const capabilities = slot?.activeCapabilities ?? { genui: "none" };
        const additions: string[] = [];

        if (capabilities.genui === "openui") {
          const pluginOpenUIComponents = this.options.pluginHost?.listOpenUIComponents() ?? [];
          additions.push(
            formatCoreOpenUIPrompt(this.cachedOpenUiSkillNote, pluginOpenUIComponents),
          );
        } else {
          additions.push(
            "[Client Capability] This client currently renders plain Markdown only. Do not output ```openui blocks.",
          );
        }

        const glossary = this.options.extensions?.getActiveGlossary() ?? [];
        if (glossary.length > 0) {
          additions.push(
            [
              "[Active Domain Glossary]",
              ...glossary.map((g) => {
                const aliasText = g.aliases.length > 0 ? ` (aliases: ${g.aliases.join(", ")})` : "";
                return `- ${g.term}${aliasText}: ${g.definition}`;
              }),
            ].join("\n"),
          );
        }

        if (slot && this.options.contextReceipts) {
          const pending = this.options.contextReceipts.listPending(slot.sessionId);
          if (pending.length > 0) {
            slot.inFlightReceiptIds = pending.map((r) => r.receiptId);
            additions.push(formatContextReceiptsBlock(pending));
          } else {
            slot.inFlightReceiptIds = [];
          }
        }

        return {
          systemPrompt: `${event.systemPrompt}\n\n${additions.join("\n\n")}`,
        };
      });
    };
  }

  private getEventHost() {
    return {
      meta: this.meta,
      dataSnapshots: this.options.dataSnapshots,
      contextReceipts: this.options.contextReceipts,
      emit: (payload: RawEventPayload) => this.emit(payload),
      emitQueueUpdated: (slot: SessionSlot) => this.emitQueueUpdated(slot),
      emitSessionUpdated: (slot: SessionSlot) => this.emitSessionUpdated(slot),
      setSlotStatus: (slot: SessionSlot, next: SessionStatus) => this.setSlotStatus(slot, next),
      clearStartTimer: (slot: SessionSlot) => this.clearStartTimer(slot),
      resetSlotTurn: (slot: SessionSlot) => this.resetSlotTurn(slot),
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
    const pendingUiApprovals = new Map<
      string,
      { record: ApprovalRecord; targetScope: string; canonicalArgsHash: string }
    >();

    const syncSlotStatusAfterApproval = (slot: SessionSlot) => {
      const pendingCount = slot.approval.getPending().length + slot.pendingUiApprovals.size;
      if (pendingCount === 0 && slot.session?.isStreaming) {
        this.setSlotStatus(slot, "running");
      } else if (pendingCount === 0) {
        this.setSlotStatus(slot, "idle");
      }
      this.emitSessionUpdated(slot);
    };

    const formatPersistentApprovalPreview = (record: PersistentApprovalRecord): string => {
      const lines = [record.title ?? record.kind];
      if (record.message) lines.push(record.message);
      if (record.serverComputedDiff.length > 0) {
        lines.push("", "Diff:");
        for (const entry of record.serverComputedDiff.slice(0, 20)) {
          lines.push(
            `- ${entry.targetUri} · ${entry.field}: ${JSON.stringify(entry.before)} → ${JSON.stringify(entry.after)}`,
          );
        }
      }
      lines.push("", `argsHash: ${record.canonicalArgsHash.slice(0, 16)}`);
      return lines.join("\n").slice(0, 1500);
    };

    const uiBridge: HeadlessUiBridge | undefined = this.options.approvals
      ? createHeadlessUiBridge({
          approvals: this.options.approvals,
          defaultTimeoutMs: this.options.approvalTimeoutMs,
          onApprovalCreated: (record) => {
            if (!slotRef) return;
            const uiRecord: ApprovalRecord = {
              approvalId: record.approvalId,
              turnId: slotRef.activeTurnId || "pending",
              toolCallId: record.approvalId,
              toolName: record.title ?? "cli_call",
              riskLevel:
                record.riskLevel === "prod_write" || record.riskLevel === "destructive"
                  ? "high"
                  : "medium",
              preview: formatPersistentApprovalPreview(record),
              expiresAt: record.expiresAt,
            };
            slotRef.pendingUiApprovals.set(record.approvalId, {
              record: uiRecord,
              targetScope: record.targetScope,
              canonicalArgsHash: record.canonicalArgsHash,
            });
            this.setSlotStatus(slotRef, "waiting_approval");
            this.emit({
              type: "approval_required",
              sessionId: slotRef.sessionId,
              approval: uiRecord,
            });
            this.emitSessionUpdated(slotRef);
          },
          onApprovalSettled: (approvalId, decision) => {
            if (!slotRef) return;
            slotRef.pendingUiApprovals.delete(approvalId);
            this.emit({
              type: "approval_resolved",
              sessionId: slotRef.sessionId,
              approvalId,
              decision,
            });
            syncSlotStatusAfterApproval(slotRef);
          },
        })
      : undefined;

    const pluginToolOpts = {
      authMode: this.options.authMode,
      dataSnapshots: this.options.dataSnapshots,
      audit: this.options.audit,
      approvals: this.options.approvals,
      grants: this.options.grants,
      uiBridge,
      sessionId: sessionManager.getSessionId(),
    };
    const readOnlyTools = buildReadOnlyPluginTools(
      this.options.operations,
      this.options.pluginHost,
      pluginToolOpts,
    );
    const metaTools = buildCliMetaTools(
      this.options.operations,
      this.options.pluginHost,
      pluginToolOpts,
    );
    const customTools = [...readOnlyTools, ...metaTools];
    // Allow read-only discovery/query tools without spurious shell-approval modals;
    // `cli_call` writes remain strictly gated by `invokeGuardedOperation` + `uiBridge`.
    const trustedReadTools = new Set<string>([
      ...readOnlyTools.map((t) => t.name),
      "cli_catalog",
      "cli_inspect",
      "cli_preview",
      "cli_call",
    ]);

    const approval = createApprovalController({
      timeoutMs: this.options.approvalTimeoutMs,
      getActiveTurnId: () => slotRef?.activeTurnId || "pending",
      trustedReadTools,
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
        syncSlotStatusAfterApproval(slotRef);
      },
    });

    const resourceLoader = new DefaultResourceLoader({
      cwd: this.options.workspaceDir,
      agentDir: this.options.agentDir,
      extensionFactories: [approval.extension, this.createClientContextExtension(() => slotRef)],
      ...(this.options.additionalSkillPaths && this.options.additionalSkillPaths.length > 0
        ? { additionalSkillPaths: this.options.additionalSkillPaths }
        : {}),
    });
    await resourceLoader.reload();

    const { session, modelFallbackMessage } = await createAgentSession({
      cwd: this.options.workspaceDir,
      agentDir: this.options.agentDir,
      modelRuntime: this.options.modelRuntime,
      resourceLoader,
      sessionManager,
      ...(customTools.length > 0 ? { customTools } : {}),
    });

    if (modelFallbackMessage) {
      logWarn(`model notice: ${modelFallbackMessage}`);
    }

    const ts = nowIso();
    const slot: SessionSlot = {
      sessionId: session.sessionId,
      session,
      sessionManager,
      approval,
      uiBridge,
      pendingUiApprovals,
      unsubscribe: () => {},
      status: "idle",
      activeTurnId: "",
      activeTurnText: "",
      activeTurnThinking: "",
      activeTools: new Map(),
      activeCapabilities: { genui: "none" },
      inFlightReceiptIds: [],
      seenRequests: new Map(),
      queuedMessages: [],
      queueChain: Promise.resolve(),
      isMutatingQueue: false,
      createdAt: seed?.createdAt ?? ts,
      updatedAt: seed?.updatedAt ?? ts,
      lastAccessAt: Date.now(),
      customTitle: seed?.customTitle ?? sessionManager.getSessionName(),
      firstMessage: seed?.firstMessage ?? "",
      messageCount: seed?.messageCount ?? session.messages.length,
      lastTurnFailure: this.meta.get(session.sessionId).lastTurnFailure,
      diskPath: seed?.diskPath ?? sessionManager.getSessionFile() ?? undefined,
    };
    slotRef = slot;
    const host = this.getEventHost();
    slot.unsubscribe = session.subscribe((event) => handlePiSessionEvent(host, slot, event));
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
    const startedAt = nowIso();
    slot.startingSince = startedAt;
    const timer = setTimeout(() => {
      if (this.disposed || !slot.startingSince || slot.startingSince !== startedAt) return;
      slot.startTimer = undefined;
      slot.startingSince = undefined;
      const failure: TurnFailure = {
        reason: "start_timeout",
        message: `启动超时（${Math.round(timeoutMs / 1000)}s 内未收到响应），已自动停止。`,
        at: nowIso(),
      };
      this.resetSlotTurn(slot);
      slot.inFlightReceiptIds = [];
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

  private emitSessionUpdated(slot: SessionSlot): void {
    this.emit({
      type: "session_updated",
      sessionId: slot.sessionId,
      session: buildSummaryFromSlot(slot, this.meta),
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

  private getActiveSlot(): SessionSlot {
    const slot = this.slots.get(this.activeSessionId);
    if (!slot) {
      throw new AppError("INTERNAL", "No active session available");
    }
    return slot;
  }

  private assertSessionAccess(sessionId: string, actor?: Principal): void {
    if (actor?.kind !== "user" || actor.authMode !== "team") return;
    if (hasRole(actor, "admin")) return;
    const owner = this.meta.get(sessionId).ownerActorId;
    if (owner && owner !== actor.actorId) {
      throw new AppError("UNAUTHORIZED", "You do not have access to this session");
    }
  }

  private evictIdleSlotsIfNeeded(): void {
    const limit = this.options.maxLoadedSlots ?? 24;
    if (this.slots.size <= limit) return;
    const candidates = [...this.slots.values()]
      .filter(
        (s) =>
          s.sessionId !== this.activeSessionId &&
          s.status === "idle" &&
          !s.session.isStreaming &&
          s.approval.getPending().length === 0 &&
          s.queuedMessages.length === 0,
      )
      .sort((a, b) => a.lastAccessAt - b.lastAccessAt);
    while (this.slots.size > limit && candidates.length > 0) {
      const oldest = candidates.shift();
      if (!oldest) break;
      this.clearStartTimer(oldest);
      oldest.unsubscribe();
      oldest.session.dispose();
      this.slots.delete(oldest.sessionId);
    }
  }

  private async ensureSlot(sessionId?: string): Promise<SessionSlot> {
    if (!sessionId) {
      const active = this.getActiveSlot();
      active.lastAccessAt = Date.now();
      return active;
    }
    if (this.deletingSessionIds.has(sessionId)) {
      throw new AppError("NOT_FOUND", `Session deleted: ${sessionId}`);
    }
    const existing = this.slots.get(sessionId);
    if (existing) {
      existing.lastAccessAt = Date.now();
      return existing;
    }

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
      this.evictIdleSlotsIfNeeded();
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

  private getQueueCallbacks() {
    return {
      emitQueueUpdated: (slot: SessionSlot) => this.emitQueueUpdated(slot),
      emitSessionUpdated: (slot: SessionSlot) => this.emitSessionUpdated(slot),
    };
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
      pendingApprovals: [
        ...slot.approval.getPending(),
        ...[...slot.pendingUiApprovals.values()].map((item) => item.record),
      ],
      queuedMessages: slot.queuedMessages.map(toQueuedDto),
      startingSince: slot.startingSince,
      lastTurnFailure: slot.lastTurnFailure ?? this.meta.get(slot.sessionId).lastTurnFailure,
      activeModel: getSlotActiveModel(slot),
      serverEpoch: this.serverEpoch,
      lastSeq: this.events.lastSeq,
    };
  }

  async getSnapshotOrLoad(sessionId?: string, actor?: Principal): Promise<CocoSnapshot> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return this.getSnapshot(slot.sessionId);
  }

  async listSessions(actor?: Principal): Promise<SessionSummary[]> {
    const diskSessions = await this.listDiskSessions();
    const summaries = new Map<string, SessionSummary>();

    for (const info of diskSessions) {
      summaries.set(info.id, buildSummaryFromDisk(info, this.meta));
    }
    for (const slot of this.slots.values()) {
      summaries.set(slot.sessionId, buildSummaryFromSlot(slot, this.meta));
    }

    const canSeeAll =
      actor?.kind !== "user" || actor.authMode !== "team" || hasRole(actor, "admin");
    return [...summaries.values()]
      .filter((s) => {
        if (canSeeAll) return true;
        const owner = this.meta.get(s.sessionId).ownerActorId;
        return !owner || owner === actor.actorId;
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }

  private async createSessionSlot(
    input?: CreateSessionInput,
    ownerActorId?: string,
  ): Promise<{ slot: SessionSlot; summary: SessionSummary }> {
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
    return { slot, summary: buildSummaryFromSlot(slot, this.meta) };
  }

  async createSession(
    input?: CreateSessionInput,
    actor?: Principal,
  ): Promise<{ sessionId: string; session: SessionSummary }> {
    const { slot, summary } = await this.createSessionSlot(input, actor?.actorId);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return { sessionId: slot.sessionId, session: summary };
  }

  async selectSession(sessionId: string, actor?: Principal): Promise<CocoSnapshot> {
    this.assertSessionAccess(sessionId, actor);
    const slot = await this.ensureSlot(sessionId);
    this.activeSessionId = slot.sessionId;
    if (this.meta.get(slot.sessionId).unread) {
      this.meta.set(slot.sessionId, { unread: false });
      this.emitSessionUpdated(slot);
    }
    return this.getSnapshot(slot.sessionId);
  }

  async markSessionRead(sessionId: string, actor?: Principal): Promise<{ ok: true }> {
    this.assertSessionAccess(sessionId, actor);
    const slot = this.slots.get(sessionId);
    if (this.meta.get(sessionId).unread) {
      this.meta.set(sessionId, { unread: false });
      if (slot) {
        this.emitSessionUpdated(slot);
      }
    }
    return { ok: true };
  }

  async renameSession(
    sessionId: string,
    title: string,
    actor?: Principal,
  ): Promise<SessionSummary> {
    this.assertSessionAccess(sessionId, actor);
    const trimmed = title.trim();
    if (!trimmed) {
      throw new AppError("BAD_REQUEST", "Session title cannot be empty");
    }
    const slot = await this.ensureSlot(sessionId);
    slot.sessionManager.appendSessionInfo(trimmed);
    slot.customTitle = trimmed;
    slot.updatedAt = nowIso();
    const summary = buildSummaryFromSlot(slot, this.meta);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async archiveSession(
    sessionId: string,
    archived: boolean,
    actor?: Principal,
  ): Promise<SessionSummary> {
    this.assertSessionAccess(sessionId, actor);
    const slot = await this.ensureSlot(sessionId);
    this.meta.set(slot.sessionId, { archived, unread: archived ? false : undefined });
    const summary = buildSummaryFromSlot(slot, this.meta);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async pinSession(sessionId: string, pinned: boolean, actor?: Principal): Promise<SessionSummary> {
    this.assertSessionAccess(sessionId, actor);
    const slot = await this.ensureSlot(sessionId);
    this.meta.set(slot.sessionId, { pinned });
    const summary = buildSummaryFromSlot(slot, this.meta);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return summary;
  }

  async deleteSession(
    sessionId: string,
    actor?: Principal,
  ): Promise<{ ok: true; nextSessionId: string }> {
    this.assertSessionAccess(sessionId, actor);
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
      this.evictedLastDeltaSeqBySession.delete(sessionId);

      this.emit({ type: "session_deleted", sessionId });

      if (this.activeSessionId === sessionId) {
        const remaining = (await this.listSessions()).filter((s) => !s.archived);
        if (remaining[0]) {
          const nextSlot = await this.ensureSlot(remaining[0].sessionId);
          this.activeSessionId = nextSlot.sessionId;
        } else {
          const created = await this.createSession(undefined, actor);
          this.activeSessionId = created.sessionId;
        }
      }

      return { ok: true, nextSessionId: this.activeSessionId };
    } finally {
      this.deletingSessionIds.delete(sessionId);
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
      const failure: TurnFailure = { reason: "prompt_failed", message, at: nowIso() };
      this.resetSlotTurn(slot);
      slot.inFlightReceiptIds = [];
      slot.approval.denyAll("deny");
      slot.uiBridge?.denyAllPending();
      slot.lastError = message;
      slot.lastTurnFailure = failure;
      this.meta.set(slot.sessionId, { inFlightTurn: undefined, lastTurnFailure: failure });
      this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure });
      this.emit({ type: "error", sessionId: slot.sessionId, code: "prompt_failed", message });
      this.setSlotStatus(slot, "idle");
      this.emitSessionUpdated(slot);
    });
  }

  private validateAttachmentPaths(attachments: NonNullable<SendInput["attachments"]>): void {
    if (!this.options.inboxDir) return;
    for (const att of attachments) {
      if (!isInsideRoot(this.options.inboxDir, att.path)) {
        throw new AppError("BAD_REQUEST", `Attachment path is outside inbox: ${att.name}`);
      }
    }
  }

  async send(input: SendInput, uiAction?: UiActionMeta, actor?: Principal): Promise<SendResult> {
    const slot = await this.ensureSlot(input.sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    const cached = getCachedRequest(slot, input.clientRequestId);
    if (cached) return cached;

    if (input.attachments && input.attachments.length > 0) {
      this.validateAttachmentPaths(input.attachments);
    }

    slot.activeCapabilities = input.capabilities;

    const cleanText = uiAction ? input.text : stripUiActionMarker(input.text);
    const attachmentNote =
      input.attachments && input.attachments.length > 0
        ? `\n\n[Attachments]\n${input.attachments.map((a) => `- ${sanitizeAttachmentName(a.name)} (${a.path})`).join("\n")}`
        : "";
    const marker = uiAction ? encodeUiActionMarker(uiAction) : "";
    const promptText = `${marker}${cleanText}${attachmentNote}`;
    const ts = nowIso();

    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      text: `${cleanText}${attachmentNote}`,
      uiAction,
      timestamp: ts,
    };

    if (!slot.firstMessage && !uiAction) {
      slot.firstMessage = cleanText;
    }
    slot.updatedAt = ts;
    slot.lastError = undefined;
    if (this.meta.get(slot.sessionId).archived) {
      this.meta.set(slot.sessionId, { archived: false });
    }

    if (slot.session.isStreaming) {
      return withQueueLock(slot, async () => {
        if (input.mode === "interrupt") {
          // Pause earlier queued items first so nothing is lost if abort fails, then run this prompt.
          pauseSessionQueue(slot, this.getQueueCallbacks());
          slot.approval.denyAll("deny");
          await slot.session.abort();
          slot.messageCount += 1;
          this.startIdlePrompt(slot, promptText, userMessage);
          const result: SendResult = { accepted: true, dispatch: "interrupt_requested" };
          cacheRequest(slot, input.clientRequestId, result);
          return result;
        }

        const mode = input.mode === "follow_up" ? "follow_up" : "steer";
        const queuedItem: TrackedQueuedMessage = {
          id: userMessage.id,
          text: userMessage.text,
          promptText,
          mode,
          paused: false,
          createdAt: ts,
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
        cacheRequest(slot, input.clientRequestId, result);
        return result;
      });
    }

    slot.messageCount += 1;
    this.startIdlePrompt(slot, promptText, userMessage);
    const result: SendResult = { accepted: true, dispatch: "started" };
    cacheRequest(slot, input.clientRequestId, result);
    return result;
  }

  async withdrawQueued(
    sessionId: string | undefined,
    itemId: string,
    actor?: Principal,
  ): Promise<WithdrawQueuedResult> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return withdrawSlotQueued(slot, itemId, this.getQueueCallbacks());
  }

  async dispatchQueued(
    sessionId: string | undefined,
    itemId: string,
    mode: "auto" | "interrupt",
    capabilities: ClientCapabilities,
    actor?: Principal,
  ): Promise<SendResult> {
    const withdrawn = await this.withdrawQueued(sessionId, itemId, actor);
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
      actor,
    );
  }

  async submitAction(input: ActionInput, actor?: Principal): Promise<ActionResult> {
    if (input.kind === "approval") {
      if (!input.sessionId) {
        throw new AppError("BAD_REQUEST", "sessionId is required for approval actions");
      }
      this.assertSessionAccess(input.sessionId, actor);
      const slot = this.slots.get(input.sessionId);
      if (!slot) return { ok: false };
      const ok = slot.approval.resolve(input.id, input.payload.decision);
      if (ok) {
        return { ok: true, dispatch: "resolved" };
      }
      const pendingUi = slot.pendingUiApprovals.get(input.id);
      if (pendingUi && slot.uiBridge && this.options.approvals) {
        if (actor?.kind !== "user") {
          throw new AppError("UNAUTHORIZED", "Authenticated user required to resolve approval");
        }
        const resolved = this.options.approvals.resolve({
          approvalId: input.id,
          targetScope: pendingUi.targetScope,
          decision: input.payload.decision,
          expectedCanonicalArgsHash: pendingUi.canonicalArgsHash,
          actor,
        });
        slot.uiBridge.notifySettled(input.id, resolved.status === "approved");
        return { ok: true, dispatch: "resolved" };
      }
      return { ok: false };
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
      actor,
    );

    return { ok: res.accepted || res.dispatch === "duplicate", dispatch: res.dispatch };
  }

  notifyPersistentApprovalSettled(approvalId: string, approved: boolean): void {
    for (const slot of this.slots.values()) {
      if (slot.pendingUiApprovals.has(approvalId)) {
        slot.uiBridge?.notifySettled(approvalId, approved);
      }
    }
  }

  async stop(sessionId?: string, actor?: Principal): Promise<void> {
    const slot = sessionId ? this.slots.get(sessionId) : this.getActiveSlot();
    if (!slot) return;
    this.assertSessionAccess(slot.sessionId, actor);
    await withQueueLock(slot, async () => {
      const wasStreaming = slot.session.isStreaming;
      this.clearStartTimer(slot);
      pauseSessionQueue(slot, this.getQueueCallbacks());
      slot.approval.denyAll("deny");
      slot.uiBridge?.denyAllPending();
      await slot.session.abort();
      if (!wasStreaming) {
        this.meta.set(slot.sessionId, { inFlightTurn: undefined });
        this.setSlotStatus(slot, "idle");
        this.emitSessionUpdated(slot);
      }
    });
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

  async selectModel(input: SelectModelInput, actor?: Principal): Promise<ActiveModel> {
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
    this.assertSessionAccess(slot.sessionId, actor);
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

  emitUiActionUpdated(state: UiActionStateDto): void {
    this.emit({
      type: "ui_action_updated",
      sessionId: state.sessionId,
      state,
    });
  }

  emitEntityInvalidated(event: {
    sessionId?: string;
    entityUris: string[];
    newPreimageHash?: string;
    sourceActionId?: string;
    reason: string;
  }): void {
    if (event.entityUris.length === 0) return;
    this.emit({
      type: "entity_invalidated",
      sessionId: event.sessionId,
      entityUris: event.entityUris,
      ...(event.newPreimageHash ? { newPreimageHash: event.newPreimageHash } : {}),
      ...(event.sourceActionId ? { sourceActionId: event.sourceActionId } : {}),
      reason: event.reason,
    });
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
