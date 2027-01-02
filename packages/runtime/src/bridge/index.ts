import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type SessionInfo, SessionManager } from "@earendil-works/pi-coding-agent";
import { assertInboxAttachment } from "../attachments.js";
import { DEFAULT_START_TIMEOUT_MS } from "../constants.js";
import type { Principal } from "../domain/auth.js";
import { type DomainDb, nextServerEpoch, openDomainDb } from "../domain/storage/db.js";
import { AppError, toErrorMessage } from "../errors.js";
import {
  encodeMessageQuotesMarker,
  encodeUiActionMarker,
  formatMessageQuotesPrompt,
  sanitizeAttachmentName,
  stripMessageMarkers,
  stripMessageQuotesPromptBlock,
} from "../messages.js";
import { createProviderController, type ProviderController } from "../providers.js";
import type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  CreateSessionInput,
  ForkSessionInput,
  ForkSessionResult,
  ModelInfo,
  RemoveQueuedResult,
  ReorderQueuedResult,
  SelectModelInput,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  TurnFailure,
  UiActionMeta,
  UiActionStateDto,
  UpdateQueuedResult,
  WithdrawQueuedResult,
} from "../rpc/types.js";
import { SessionMetaStore } from "../session-meta.js";
import { nowIso } from "../utils.js";
import { WorkspaceFolderStore } from "../workspace-folders.js";
import {
  buildSummaryFromDisk,
  buildSummaryFromSlot,
  deriveSessionTitle,
  getPendingApprovals,
  getSlotActiveModel,
  snapshotMessages,
  toQueuedDto,
} from "./event-mapper.js";
import {
  bindSelection,
  busy,
  getDefaultModel,
  requireSelection,
  sameSelection,
  saveDefaultModel,
} from "./model-selection.js";
import {
  cacheRequest,
  getCachedRequest,
  pauseSessionQueue,
  removeSlotQueued,
  reorderSlotQueued,
  updateSlotQueued,
  withdrawSlotQueued,
  withdrawSlotQueuedUnlocked,
  withQueueLock,
} from "./queue.js";
import { SessionAccess } from "./session-access.js";
import { SessionEvents } from "./session-events.js";
import { mountPiSession, type SessionSeed } from "./session-runtime.js";
import { generateTitle } from "./session-title.js";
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
  private readonly providers: ProviderController;
  private readonly domainDb: DomainDb;
  private readonly ownsDomainDb: boolean;
  private readonly serverEpoch: number;
  private readonly meta: SessionMetaStore;
  private readonly folders: WorkspaceFolderStore;
  private readonly events = new SessionEvents();
  private readonly access: SessionAccess;
  private readonly slots = new Map<string, SessionSlot>();
  private readonly loadingSlots = new Map<string, Promise<SessionSlot>>();
  private readonly deletingSessionIds = new Set<string>();
  private readonly cachedOpenUiSkillNote: string;
  private disposed = false;
  private activeSessionId = "";

  private constructor(options: CocoBridgeOptions, domainDb: DomainDb, ownsDomainDb: boolean) {
    this.options = options;
    this.providers =
      options.providers ??
      createProviderController({
        modelRuntime: options.modelRuntime,
        isInUse: (id) => this.isProviderInUse(id),
      });
    this.domainDb = domainDb;
    this.ownsDomainDb = ownsDomainDb;
    this.serverEpoch = nextServerEpoch(domainDb);
    this.meta = new SessionMetaStore(domainDb, options.sessionsDir);
    this.folders = new WorkspaceFolderStore(domainDb);
    this.access = new SessionAccess(this.meta);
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

    for (const folderId of bridge.folders.purgeVirtualFolders()) {
      bridge.meta.clearGroup(folderId);
    }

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
      return await SessionManager.listAll(this.options.sessionsDir);
    } catch {
      return [];
    }
  }

  private getEventHost() {
    return {
      meta: this.meta,
      providers: this.providers,
      operations: this.options.operations,
      pluginHost: this.options.pluginHost,
      dataSnapshots: this.options.dataSnapshots,
      contextReceipts: this.options.contextReceipts,
      emit: (payload: RawEventPayload) => this.emit(payload),
      emitQueueUpdated: (slot: SessionSlot) => this.emitQueueUpdated(slot),
      emitSessionUpdated: (slot: SessionSlot) => this.emitSessionUpdated(slot),
      setSlotStatus: (slot: SessionSlot, next: SessionStatus) => this.setSlotStatus(slot, next),
      clearStartTimer: (slot: SessionSlot) => this.clearStartTimer(slot),
      resetSlotTurn: (slot: SessionSlot) => this.resetSlotTurn(slot),
      finishTitle: (slot: SessionSlot, succeeded: boolean) => {
        const request = slot.titleRequest;
        slot.titleRequest = undefined;
        if (
          !succeeded ||
          !request ||
          slot.customTitle ||
          this.disposed ||
          this.deletingSessionIds.has(slot.sessionId)
        )
          return;
        void generateTitle(slot, request, this.options.modelRuntime, this.providers, () =>
          this.emitSessionUpdated(slot),
        );
      },
    };
  }

  private async mountSlot(manager: SessionManager, seed?: SessionSeed) {
    const slot = await mountPiSession(
      this.options,
      this.getEventHost(),
      this.cachedOpenUiSkillNote,
      manager,
      seed,
    );
    this.slots.set(slot.sessionId, slot);
    return slot;
  }

  private emit(payload: RawEventPayload) {
    return this.events.emit(payload);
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
      slot.titleRequest = undefined;
      this.resetSlotTurn(slot);
      slot.inFlightReceiptIds = [];
      slot.approval.denyAll("deny");
      slot.uiBridge?.denyAllPending();
      slot.lastError = failure.message;
      slot.lastTurnFailure = failure;
      slot.activeTurnAttention = undefined;
      slot.lastTurnAttention = undefined;
      this.meta.set(slot.sessionId, {
        inFlightTurn: undefined,
        lastTurnFailure: failure,
        lastTurnAttention: undefined,
      });
      void slot.session.abort().catch(() => {});
      this.setSlotStatus(slot, "idle");
      this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure });
      this.emit({ type: "turn_attention", sessionId: slot.sessionId, attention: null });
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
    slot.run = undefined;
    slot.activeTurnId = "";
    slot.activeTurnText = "";
    slot.activeTurnThinking = "";
    slot.activeTools.clear();
    slot.activeTurnAttention = undefined;
  }

  private getActiveSlot(): SessionSlot {
    const slot = this.slots.get(this.activeSessionId);
    if (!slot) {
      throw new AppError("INTERNAL", "No active session available");
    }
    return slot;
  }

  assertSessionAccess(sessionId: string, actor?: Principal) {
    this.access.assert(sessionId, actor);
  }
  canReadSession(sessionId: string, actor: Principal) {
    return this.access.canRead(sessionId, actor);
  }

  pluginApprovalContext(actor: Principal) {
    const { sessionId, uiBridge } = this.getActiveSlot();
    this.assertSessionAccess(sessionId, actor);
    if (!uiBridge?.confirmWithId) throw new AppError("UNAUTHORIZED", "Approval bridge unavailable");
    return { sessionId, uiBridge };
  }

  private evictIdleSlotsIfNeeded(): void {
    const limit = this.options.maxLoadedSlots ?? 24;
    if (this.slots.size <= limit) return;
    const candidates = [...this.slots.values()]
      .filter(
        (s) =>
          s.sessionId !== this.activeSessionId &&
          !this.loadingSlots.has(s.sessionId) &&
          s.status === "idle" &&
          !s.session.isStreaming &&
          getPendingApprovals(s).length === 0 &&
          s.queuedMessages.length === 0,
      )
      .sort((a, b) => a.lastAccessAt - b.lastAccessAt);
    while (this.slots.size > limit && candidates.length > 0) {
      const oldest = candidates.shift();
      if (!oldest) break;
      this.clearStartTimer(oldest);
      oldest.approval.denyAll("deny");
      oldest.uiBridge?.denyAllPending();
      oldest.unsubscribe();
      oldest.titleJob?.abort.abort();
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

  getModelUsage(sessionId: string, actor?: Principal) {
    this.assertSessionAccess(sessionId, actor);
    const slot = this.slots.get(sessionId);
    if (!slot?.selection) return null;
    const { tokens, contextUsage } = slot.session.getSessionStats();
    // Pi normalizes uncached input, cache reads and cache writes into disjoint counts.
    // A provider that omits cache metrics also produces zeroes, not evidence of a 0% hit rate.
    const promptTokens = tokens.input + tokens.cacheRead + tokens.cacheWrite;
    return {
      tokens,
      contextPercent: contextUsage?.percent ?? null,
      contextTokens: contextUsage?.tokens ?? null,
      contextWindow: contextUsage?.contextWindow ?? null,
      cacheHitPercent:
        tokens.cacheRead || tokens.cacheWrite ? (100 * tokens.cacheRead) / promptTokens : null,
    };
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
      messages: snapshotMessages(slot, this.options),
      pinnedHistoryId: this.meta.get(slot.sessionId).pinnedHistoryId,
      ...(this.meta.get(slot.sessionId).forkedFromSessionId
        ? {
            forkedFrom: {
              sessionId: this.meta.get(slot.sessionId).forkedFromSessionId as string,
              messageId: this.meta.get(slot.sessionId).forkedFromMessageId,
            },
          }
        : {}),
      activeTurnId: slot.activeTurnId || undefined,
      activeTurnText: slot.activeTurnText,
      activeTurnThinking: slot.activeTurnThinking,
      activeTools: [...slot.activeTools.values()],
      pendingApprovals: getPendingApprovals(slot),
      queuedMessages: slot.queuedMessages.map(toQueuedDto),
      startingSince: slot.startingSince,
      lastTurnFailure: slot.lastTurnFailure ?? this.meta.get(slot.sessionId).lastTurnFailure,
      lastTurnAttention: slot.lastTurnAttention ?? this.meta.get(slot.sessionId).lastTurnAttention,
      activeModel: getSlotActiveModel(slot),
      serverEpoch: this.serverEpoch,
      lastSeq: this.events.lastSeq,
    };
  }

  getTurnDebugContext(sessionId?: string, actor?: Principal) {
    const resolvedId = sessionId ?? this.activeSessionId;
    this.assertSessionAccess(resolvedId, actor);
    return this.slots.get(resolvedId)?.lastDebugContext ?? null;
  }

  async getSnapshotOrLoad(sessionId?: string, actor?: Principal): Promise<CocoSnapshot> {
    if (!sessionId && !this.access.canRead(this.activeSessionId, actor)) {
      const own = (await this.listSessions(actor)).find((s) => !s.archived);
      sessionId = own?.sessionId ?? (await this.createSession(undefined, actor)).sessionId;
    }
    this.assertSessionAccess(sessionId ?? this.activeSessionId, actor);
    const slot = await this.ensureSlot(sessionId);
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

    return [...summaries.values()]
      .filter((s) => this.access.canRead(s.sessionId, actor))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }

  private async createSessionSlot(
    input?: CreateSessionInput,
    ownerActorId?: string,
  ): Promise<{ slot: SessionSlot; summary: SessionSummary }> {
    let targetCwd = resolve(this.options.workspaceDir);
    if (input?.groupId) {
      const folder = this.folders.get(input.groupId);
      if (!folder) {
        throw new AppError("NOT_FOUND", `工作目录不存在：${input.groupId}`);
      }
      let isDir = false;
      try {
        isDir = statSync(folder.path).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) {
        throw new AppError("BAD_REQUEST", `工作目录不存在或无法访问：${folder.path}`);
      }
      targetCwd = resolve(folder.path);
    }
    const manager = SessionManager.create(targetCwd, this.options.sessionsDir);
    const customTitle = input?.title?.trim() || undefined;
    if (customTitle) {
      manager.appendSessionInfo(customTitle);
    }

    const slot = await this.mountSlot(manager, { customTitle });
    if (input?.groupId || input?.parentSessionId || input?.placement || ownerActorId) {
      this.meta.set(slot.sessionId, {
        ...(input?.groupId ? { groupId: input.groupId } : {}),
        ...(input?.parentSessionId ? { parentSessionId: input.parentSessionId } : {}),
        ...(input?.placement ? { placement: input.placement } : {}),
        ...(ownerActorId ? { ownerActorId } : {}),
      });
    }

    this.activeSessionId = slot.sessionId;
    this.evictIdleSlotsIfNeeded();
    return { slot, summary: buildSummaryFromSlot(slot, this.meta) };
  }

  private reusableDraft(actor?: Principal) {
    const preferred = this.getDefaultModel();
    const matches = (slot: SessionSlot) => {
      if (
        busy(slot) ||
        slot.isMutatingQueue ||
        slot.messageCount ||
        slot.firstMessage ||
        slot.customTitle ||
        slot.session.messages.length ||
        slot.lastTurnFailure ||
        slot.lastTurnAttention ||
        this.deletingSessionIds.has(slot.sessionId) ||
        !sameSelection(slot.selection, preferred) ||
        !this.access.canRead(slot.sessionId, actor)
      )
        return false;
      const meta = this.meta.get(slot.sessionId);
      return (
        !meta.pinned &&
        !meta.archived &&
        !meta.groupId &&
        !meta.unread &&
        !meta.parentSessionId &&
        !meta.placement
      );
    };
    const active = this.getActiveSlot();
    return matches(active) ? active : [...this.slots.values()].find(matches);
  }

  async createSession(
    input?: CreateSessionInput,
    actor?: Principal,
  ): Promise<{ sessionId: string; session: SessionSummary; reused?: true }> {
    // Never rebind a draft (possibly with unsent files) to a different billing source.
    if (
      input?.reuseEmpty &&
      !input.title &&
      !input.groupId &&
      !input.parentSessionId &&
      !input.placement
    ) {
      const draft = this.reusableDraft(actor);
      if (draft) {
        draft.lastAccessAt = Date.now();
        this.activeSessionId = draft.sessionId;
        return {
          sessionId: draft.sessionId,
          session: buildSummaryFromSlot(draft, this.meta),
          reused: true,
        };
      }
    }
    const { slot, summary } = await this.createSessionSlot(input, actor?.actorId);
    this.emit({ type: "session_updated", sessionId: slot.sessionId, session: summary });
    return { sessionId: slot.sessionId, session: summary };
  }

  async selectSession(sessionId: string, actor?: Principal): Promise<CocoSnapshot> {
    this.assertSessionAccess(sessionId, actor);
    const slot = await this.ensureSlot(sessionId);
    this.activeSessionId = slot.sessionId;
    this.evictIdleSlotsIfNeeded();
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

  markSessionUnread(sessionId: string): void {
    const slot = this.slots.get(sessionId);
    this.meta.set(sessionId, { unread: true });
    if (slot) {
      this.emitSessionUpdated(slot);
    }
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
    slot.titleJob?.abort.abort();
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

  listFolders() {
    return this.folders.list();
  }

  get folderStore() {
    return this.folders;
  }

  createFolder(path: string, name?: string) {
    return this.folders.create(path, name);
  }

  renameFolder(folderId: string, name: string) {
    return this.folders.rename(folderId, name);
  }

  setFolderCollapsed(folderId: string, collapsed: boolean) {
    return this.folders.setCollapsed(folderId, collapsed);
  }

  async deleteFolder(folderId: string): Promise<{ ok: true }> {
    const affectedIds = this.meta.clearGroup(folderId);
    this.folders.delete(folderId);
    for (const sessionId of affectedIds) {
      const slot = this.slots.get(sessionId);
      if (slot) {
        const summary = buildSummaryFromSlot(slot, this.meta);
        this.emit({ type: "session_updated", sessionId, session: summary });
      }
    }
    return { ok: true };
  }

  async pinMessage(
    sessionId: string,
    historyId: string | null,
    actor?: Principal,
  ): Promise<{ ok: true; historyId: string | null }> {
    this.assertSessionAccess(sessionId, actor);
    const slot = await this.ensureSlot(sessionId);
    if (historyId !== null) {
      const messages = snapshotMessages(slot, this.options);
      const exists = messages.some((m) => m.id === historyId || m.leafEntryId === historyId);
      if (!exists) {
        throw new AppError("NOT_FOUND", `Message not found: ${historyId}`);
      }
    }
    this.meta.set(slot.sessionId, { pinnedHistoryId: historyId ?? undefined });
    this.emit({ type: "pinned_message_changed", sessionId: slot.sessionId, historyId });
    return { ok: true, historyId };
  }

  async forkSession(input: ForkSessionInput, actor?: Principal): Promise<ForkSessionResult> {
    this.assertSessionAccess(input.sessionId, actor);
    const sourceSlot = await this.ensureSlot(input.sessionId);
    const messages = snapshotMessages(sourceSlot, this.options);
    const targetIdx = messages.findIndex(
      (m) => m.id === input.upToMessageId || m.leafEntryId === input.upToMessageId,
    );
    if (targetIdx === -1) {
      throw new AppError("NOT_FOUND", `Message not found: ${input.upToMessageId}`);
    }
    const baseTitle = deriveSessionTitle(sourceSlot.customTitle, sourceSlot.firstMessage);
    const nextTitle = (input.title?.trim() || `${baseTitle}（分叉）`).slice(0, 120);

    if (input.mode === "text") {
      const endIdx = input.beforeMessage ? targetIdx : targetIdx + 1;
      const slice = messages.slice(0, endIdx);
      const historyLines = slice.map((m) => {
        const speaker = m.role === "user" ? "用户" : "Coco";
        return `### ${speaker}\n${m.text}`;
      });
      const historyText =
        slice.length > 0
          ? `以下是此前对话的历史上下文，请在此基础上继续：\n\n${historyLines.join("\n\n")}\n\n---\n\n`
          : "";
      const prefillText = input.prefillUserText
        ? `${historyText}${input.prefillUserText}`
        : historyText;
      const estimatedTokens = Math.ceil(prefillText.length / 3.5);
      const { slot: forkedSlot, summary } = await this.createSessionSlot(
        { title: nextTitle },
        actor?.actorId,
      );
      this.meta.set(forkedSlot.sessionId, {
        forkedFromSessionId: sourceSlot.sessionId,
        forkedFromMessageId: input.upToMessageId,
      });
      const updatedSummary = buildSummaryFromSlot(forkedSlot, this.meta);
      this.emit({
        type: "session_updated",
        sessionId: forkedSlot.sessionId,
        session: updatedSummary,
      });
      return {
        sessionId: forkedSlot.sessionId,
        session: updatedSummary ?? summary,
        prefillText: prefillText || undefined,
        ...(estimatedTokens > 32_000
          ? {
              warning: `历史较长（约 ${Math.round(estimatedTokens / 1000)}k token），可能超出模型上下文。`,
            }
          : {}),
      };
    }

    const targetMessage = messages[targetIdx];
    const isBeforeFirst = Boolean(input.beforeMessage && targetIdx === 0);
    const sourceFile = sourceSlot.sessionManager.getSessionFile();

    if (isBeforeFirst || !sourceFile || !existsSync(sourceFile)) {
      const { slot: forkedSlot } = await this.createSessionSlot(
        { title: nextTitle },
        actor?.actorId,
      );
      if (sourceSlot.selection) bindSelection(forkedSlot, sourceSlot.selection);
      this.meta.set(forkedSlot.sessionId, {
        forkedFromSessionId: sourceSlot.sessionId,
        forkedFromMessageId: input.upToMessageId,
      });
      const summary = buildSummaryFromSlot(forkedSlot, this.meta);
      this.emit({ type: "session_updated", sessionId: forkedSlot.sessionId, session: summary });
      return {
        sessionId: forkedSlot.sessionId,
        session: summary,
        prefillText: input.prefillUserText,
      };
    }

    const branchTarget = input.beforeMessage
      ? (() => {
          const prev = messages[targetIdx - 1];
          return prev?.leafEntryId ?? prev?.id;
        })()
      : (targetMessage?.leafEntryId ?? targetMessage?.id);

    if (!branchTarget) {
      throw new AppError("NOT_FOUND", `Branch target not found for: ${input.upToMessageId}`);
    }

    // Open a separate SessionManager so createBranchedSession never mutates the live source slot.
    const tempManager = SessionManager.open(sourceFile, this.options.sessionsDir);
    if (!tempManager.getEntry(branchTarget)) {
      throw new AppError("NOT_FOUND", `Session entry not found: ${branchTarget}`);
    }
    const branchedFile = tempManager.createBranchedSession(branchTarget);
    if (!branchedFile) {
      throw new AppError("INTERNAL", "Failed to create branched session file");
    }
    tempManager.appendSessionInfo(nextTitle);

    const forkedManager = existsSync(branchedFile)
      ? SessionManager.open(branchedFile, this.options.sessionsDir)
      : tempManager;
    const forkedSlot = await this.mountSlot(forkedManager, {
      customTitle: nextTitle,
      diskPath: existsSync(branchedFile) ? branchedFile : undefined,
      messageCount: forkedManager.buildContextEntries().filter((e) => e.type === "message").length,
      firstMessage: sourceSlot.firstMessage,
    });
    if (sourceSlot.selection) bindSelection(forkedSlot, sourceSlot.selection);
    const sourceGroupId = this.meta.get(sourceSlot.sessionId).groupId;
    this.meta.set(forkedSlot.sessionId, {
      ownerActorId: actor?.actorId,
      ...(sourceGroupId ? { groupId: sourceGroupId } : {}),
      forkedFromSessionId: sourceSlot.sessionId,
      forkedFromMessageId: input.upToMessageId,
    });
    this.activeSessionId = forkedSlot.sessionId;
    this.evictIdleSlotsIfNeeded();

    const summary = buildSummaryFromSlot(forkedSlot, this.meta);
    this.emit({ type: "session_updated", sessionId: forkedSlot.sessionId, session: summary });
    return {
      sessionId: forkedSlot.sessionId,
      session: summary,
      prefillText: input.prefillUserText,
    };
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
        slot.titleJob?.abort.abort();
        this.clearStartTimer(slot);
        slot.approval.denyAll("deny");
        slot.uiBridge?.denyAllPending();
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
      this.options.resources?.sweep(sessionId);
      this.access.rememberDeletion(this.emit({ type: "session_deleted", sessionId }));
      this.meta.delete(sessionId);
      if (this.activeSessionId === sessionId || !this.access.canRead(this.activeSessionId, actor)) {
        const remaining = (await this.listSessions(actor)).filter((s) => !s.archived);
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
    slot.activeTurnAttention = undefined;
    slot.lastTurnAttention = undefined;
    this.meta.set(slot.sessionId, {
      inFlightTurn: { startedAt: userMessage.timestamp },
      lastTurnFailure: undefined,
      lastTurnAttention: undefined,
    });
    slot.run = { previousLeaf: slot.sessionManager.getLeafId(), users: [userMessage] };
    this.emit({ type: "user_message", sessionId: slot.sessionId, message: userMessage });
    this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure: null });
    this.emit({ type: "turn_attention", sessionId: slot.sessionId, attention: null });
    this.setSlotStatus(slot, "running");
    this.startPreStartWatchdog(slot);
    this.emitSessionUpdated(slot);

    void slot.session.prompt(promptText).catch((err: unknown) => {
      this.clearStartTimer(slot);
      if (this.disposed) return;
      const message = toErrorMessage(err);
      slot.titleRequest = undefined;
      const failure: TurnFailure = { reason: "prompt_failed", message, at: nowIso() };
      this.resetSlotTurn(slot);
      slot.inFlightReceiptIds = [];
      slot.approval.denyAll("deny");
      slot.uiBridge?.denyAllPending();
      slot.lastError = message;
      slot.lastTurnFailure = failure;
      slot.activeTurnAttention = undefined;
      slot.lastTurnAttention = undefined;
      this.meta.set(slot.sessionId, {
        inFlightTurn: undefined,
        lastTurnFailure: failure,
        lastTurnAttention: undefined,
      });
      this.emit({ type: "turn_failure", sessionId: slot.sessionId, failure });
      this.emit({ type: "turn_attention", sessionId: slot.sessionId, attention: null });
      this.emit({ type: "error", sessionId: slot.sessionId, code: "prompt_failed", message });
      this.setSlotStatus(slot, "idle");
      this.emitSessionUpdated(slot);
    });
  }

  private validateAttachmentPaths(attachments: NonNullable<SendInput["attachments"]>): void {
    if (!this.options.inboxDir) return;
    for (const att of attachments) {
      assertInboxAttachment(this.options.inboxDir, att);
    }
  }

  private async sendUnlocked(
    slot: SessionSlot,
    input: SendInput,
    uiAction?: UiActionMeta,
  ): Promise<SendResult> {
    const cached = getCachedRequest(slot, input.clientRequestId);
    if (cached) return cached;
    if (input.expectedModel !== undefined && !sameSelection(input.expectedModel, slot.selection))
      throw new AppError("CONFLICT", "模型已更改，请确认后再发送。");
    this.requireCurrentModel(slot);

    if (input.attachments && input.attachments.length > 0) {
      this.validateAttachmentPaths(input.attachments);
    }

    const cleanText = uiAction
      ? input.text
      : stripMessageQuotesPromptBlock(stripMessageMarkers(input.text));
    const quotes = input.quotes?.length ? input.quotes : undefined;
    const quotesBlock = quotes ? formatMessageQuotesPrompt(quotes) : "";
    const attachmentNames =
      input.attachments && input.attachments.length > 0
        ? input.attachments.map((a) => sanitizeAttachmentName(a.name))
        : undefined;
    const attachmentNote =
      input.attachments && input.attachments.length > 0
        ? `\n\n[Attachments]\n${input.attachments.map((a) => `- ${sanitizeAttachmentName(a.name)} (${a.path})`).join("\n")}`
        : "";
    const submitted = await this.options.pluginHooks?.runEvent("UserPromptSubmit", {
      session_id: slot.sessionId,
      cwd: resolve(slot.cwd),
      prompt: cleanText + attachmentNote + quotesBlock,
    });
    if (submitted?.blockReason) throw new AppError("BAD_REQUEST", submitted.blockReason);
    if (this.disposed || this.deletingSessionIds.has(slot.sessionId))
      throw new AppError("CONFLICT", "Session closed");
    this.requireCurrentModel(slot);
    slot.requestGeneration = (slot.requestGeneration ?? 0) + 1;
    const start = async () => {
      const revision = this.options.getSkillRevision?.();
      if (slot.skillRevision !== revision) {
        await slot.session.reload();
        slot.skillRevision = revision;
      }
      slot.activeCapabilities = input.capabilities;
      slot.promptContexts = submitted?.additionalContexts;
      slot.messageCount += 1;
      this.startIdlePrompt(slot, promptText, userMessage);
    };
    const uiMarker = uiAction ? encodeUiActionMarker(uiAction) : "";
    const quotesMarker = quotes ? encodeMessageQuotesMarker(quotes) : "";
    const promptText = `${uiMarker}${quotesMarker}${cleanText}${attachmentNote}${quotesBlock}`;
    const ts = nowIso();

    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      text: `${cleanText}${attachmentNote}`,
      ...(uiAction ? { uiAction } : {}),
      ...(quotes ? { quotes } : {}),
      timestamp: ts,
    };

    if (!slot.firstMessage && !uiAction) {
      slot.firstMessage = cleanText;
      if (
        !slot.customTitle &&
        !slot.messageCount &&
        cleanText.trim() &&
        !slot.session.isStreaming
      ) {
        const model = this.getTitleModel();
        if (model) slot.titleRequest = { model, text: cleanText.slice(0, 500) };
      }
    }
    slot.updatedAt = ts;
    slot.lastError = undefined;
    if (this.meta.get(slot.sessionId).archived) {
      this.meta.set(slot.sessionId, { archived: false });
    }

    if (slot.session.isStreaming) {
      if (input.mode === "interrupt") {
        // Pause earlier queued items first so nothing is lost if abort fails, then run this prompt.
        pauseSessionQueue(slot, this.getQueueCallbacks());
        slot.approval.denyAll("deny");
        slot.uiBridge?.denyAllPending();
        await slot.session.abort();
        this.requireCurrentModel(slot);
        await start();
        const result: SendResult = { accepted: true, dispatch: "interrupt_requested" };
        cacheRequest(slot, input.clientRequestId, result);
        return result;
      }

      const mode = input.mode === "follow_up" ? "follow_up" : "steer";
      const queuedItem: TrackedQueuedMessage = {
        id: userMessage.id,
        text: userMessage.text,
        promptText,
        hookContexts: submitted?.additionalContexts,
        mode,
        paused: false,
        createdAt: ts,
        ...(uiAction ? { uiAction } : {}),
        ...(quotes ? { quotes } : {}),
        ...(slot.selection ? { model: slot.selection } : {}),
        ...(attachmentNames ? { attachmentNames } : {}),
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
    }

    await start();
    const result: SendResult = { accepted: true, dispatch: "started" };
    cacheRequest(slot, input.clientRequestId, result);
    return result;
  }

  async send(input: SendInput, uiAction?: UiActionMeta, actor?: Principal): Promise<SendResult> {
    this.assertSessionAccess(input.sessionId ?? this.activeSessionId, actor);
    const slot = await this.ensureSlot(input.sessionId);
    return withQueueLock(slot, () => this.sendUnlocked(slot, input, uiAction));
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

  async reorderQueued(
    sessionId: string | undefined,
    itemId: string,
    targetIndex: number,
    actor?: Principal,
  ): Promise<ReorderQueuedResult> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return reorderSlotQueued(slot, itemId, targetIndex, this.getQueueCallbacks());
  }

  async updateQueued(
    sessionId: string | undefined,
    itemId: string,
    text: string,
    actor?: Principal,
  ): Promise<UpdateQueuedResult> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return updateSlotQueued(slot, itemId, text, this.getQueueCallbacks());
  }

  async removeQueued(
    sessionId: string | undefined,
    itemId: string,
    actor?: Principal,
  ): Promise<RemoveQueuedResult> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return removeSlotQueued(slot, itemId, this.getQueueCallbacks());
  }

  async dispatchQueued(
    sessionId: string | undefined,
    itemId: string,
    mode: "auto" | "interrupt",
    capabilities: ClientCapabilities,
    actor?: Principal,
  ): Promise<SendResult> {
    const slot = await this.ensureSlot(sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return withQueueLock(slot, async () => {
      this.requireCurrentModel(slot);
      const expectedModel = slot.selection;
      const { result: withdrawn, removedItem } = await withdrawSlotQueuedUnlocked(
        slot,
        itemId,
        this.getQueueCallbacks(),
      );
      if (!withdrawn.ok || !withdrawn.item || !removedItem) {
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
      try {
        return await this.sendUnlocked(
          slot,
          {
            sessionId: slot.sessionId,
            expectedModel,
            text: withdrawn.item.text,
            quotes: withdrawn.item.quotes,
            mode: targetMode,
            capabilities,
            clientRequestId: `queued:${itemId}:${randomUUID()}`,
          },
          withdrawn.item.uiAction,
        );
      } catch (err) {
        // Restore the item as paused so a failed dispatch never silently drops user text.
        slot.queuedMessages.unshift({ ...removedItem, paused: true });
        this.emitQueueUpdated(slot);
        this.emitSessionUpdated(slot);
        throw err;
      }
    });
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

  notifyPersistentApprovalSettled(
    approvalId: string,
    approved: boolean,
    appliedJobId?: string,
  ): void {
    for (const slot of this.slots.values()) {
      if (slot.pendingUiApprovals.has(approvalId)) {
        slot.uiBridge?.notifySettled(approvalId, approved, appliedJobId);
      }
    }
  }

  async stop(sessionId?: string, actor?: Principal): Promise<void> {
    const slot = sessionId ? this.slots.get(sessionId) : this.getActiveSlot();
    if (!slot) return;
    this.assertSessionAccess(slot.sessionId, actor);
    await withQueueLock(slot, async () => {
      slot.requestGeneration = (slot.requestGeneration ?? 0) + 1;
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

  isProviderInUse(id: string) {
    return [...this.slots.values()].some(
      (slot) => slot.titleJob?.provider === id || (slot.selection?.provider === id && busy(slot)),
    );
  }

  private requireCurrentModel(slot: SessionSlot) {
    const entry = requireSelection(this.providers, slot.selection);
    if (
      slot.session.model?.provider !== entry.provider ||
      slot.session.model.id !== entry.modelId ||
      slot.session.thinkingLevel !== slot.selection?.thinkingLevel
    ) {
      throw new AppError("CONFLICT", "模型已更改，请重新选择模型。");
    }
  }

  listModels(): ModelInfo[] {
    return this.providers.listModels();
  }

  getTitleModel() {
    return getDefaultModel(this.options.agentDir, "title");
  }
  setTitleModel(selection: ActiveModel | null) {
    if (selection) {
      const billing = requireSelection(this.providers, selection).billing;
      if (billing === "subscription" || billing === "gateway")
        throw new AppError(
          "BAD_REQUEST",
          billing === "subscription"
            ? "交互式套餐不用于自动生成标题。"
            : "外部网关不用于自动生成标题，请选择按量付费的官方连接。",
        );
    }
    saveDefaultModel(this.options.agentDir, selection, "title");
    for (const slot of this.slots.values()) {
      slot.titleRequest = undefined;
      slot.titleJob?.abort.abort();
    }
    return selection;
  }

  getDefaultModel() {
    return getDefaultModel(this.options.agentDir);
  }
  setDefaultModel(selection: ActiveModel | null) {
    if (selection) requireSelection(this.providers, selection);
    saveDefaultModel(this.options.agentDir, selection);
    return selection;
  }

  async selectModel(input: SelectModelInput, actor?: Principal): Promise<ActiveModel> {
    const slot = await this.ensureSlot(input.sessionId);
    this.assertSessionAccess(slot.sessionId, actor);
    return withQueueLock(slot, async () => {
      if (busy(slot)) throw new AppError("CONFLICT", "请先结束运行并处理队列，再切换模型。");
      const entry = requireSelection(this.providers, input);
      if (
        slot.selection &&
        (slot.selection.provider !== input.provider ||
          slot.selection.connectionId !== input.connectionId) &&
        !input.confirmConnectionChange
      )
        throw new AppError("CONFLICT", "请确认切换计费来源和对话历史的接收方。");
      const model = this.providers.resolveModel(entry.provider, entry.modelId);
      if (!model) throw new AppError("NOT_FOUND", "模型不可用。");
      if (
        slot.session.model?.provider !== model.provider ||
        slot.session.model.id !== model.id ||
        slot.selection?.connectionId !== input.connectionId
      ) {
        await slot.session.setModel(model);
        requireSelection(this.providers, input);
      }
      if (input.thinkingLevel) slot.session.setThinkingLevel(input.thinkingLevel);
      const active = {
        provider: model.provider,
        modelId: model.id,
        connectionId: entry.connectionId,
        thinkingLevel: slot.session.thinkingLevel,
      };
      bindSelection(slot, active);
      this.emit({ type: "model_changed", sessionId: slot.sessionId, ...active });
      this.emitSessionUpdated(slot);
      return active;
    });
  }

  async *subscribe(
    afterSeq: number | undefined,
    signal?: AbortSignal,
    focusSessionId?: string,
    actor?: Principal,
  ): AsyncGenerator<CocoEvent> {
    if (focusSessionId) this.assertSessionAccess(focusSessionId, actor);
    for await (const event of this.events.subscribe(afterSeq, signal, focusSessionId)) {
      if (!event.sessionId || this.access.canRead(event.sessionId, actor, event)) yield event;
    }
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
      slot.titleJob?.abort.abort();
      this.clearStartTimer(slot);
      slot.approval.denyAll("deny");
      slot.uiBridge?.denyAllPending();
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
