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
  SelectModelInput,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  ToolCallView,
  UiActionMeta,
} from "./rpc/types.js";
import { SessionMetaStore } from "./session-meta.js";

const EVENT_BUFFER_LIMIT = 1000;
const REQUEST_ID_LIMIT = 200;
const DEFAULT_SESSION_TITLE = "新对话";

type RawEventPayload = {
  [K in CocoEvent["type"]]: Omit<Extract<CocoEvent, { type: K }>, "seq" | "ts">;
}[CocoEvent["type"]];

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
  seenRequestIds: Set<string>;
  createdAt: string;
  updatedAt: string;
  customTitle?: string;
  firstMessage: string;
  messageCount: number;
  lastError?: string;
  diskPath?: string;
}

export interface CocoBridgeOptions {
  workspaceDir: string;
  agentDir: string;
  sessionsDir: string;
  modelRuntime: ModelRuntime;
  approvalTimeoutMs: number;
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
  private readonly meta: SessionMetaStore;
  private readonly events = new EventStream<CocoEvent>({
    limit: EVENT_BUFFER_LIMIT,
    createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
  });
  private readonly slots = new Map<string, SessionSlot>();
  private activeSessionId = "";

  private constructor(options: CocoBridgeOptions) {
    this.options = options;
    this.meta = new SessionMetaStore(options.sessionsDir);
  }

  static async create(options: CocoBridgeOptions): Promise<CocoBridge> {
    const bridge = new CocoBridge(options);
    await bridge.meta.load();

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
      seenRequestIds: new Set(),
      createdAt: seed?.createdAt ?? nowIso,
      updatedAt: seed?.updatedAt ?? nowIso,
      customTitle: seed?.customTitle ?? sessionManager.getSessionName(),
      firstMessage: seed?.firstMessage ?? "",
      messageCount: seed?.messageCount ?? session.messages.length,
      diskPath: seed?.diskPath ?? sessionManager.getSessionFile() ?? undefined,
    };
    slotRef = slot;
    slot.unsubscribe = session.subscribe((event) => this.handleSessionEvent(slot, event));
    this.slots.set(slot.sessionId, slot);
    return slot;
  }

  private emit(payload: RawEventPayload): CocoEvent {
    return this.events.emit((seq, ts) => ({ ...payload, seq, ts }) as CocoEvent);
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
      lastError: slot.lastError,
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
        this.resetSlotTurn(slot);
        slot.activeTurnId = randomUUID();
        slot.lastError = undefined;
        slot.updatedAt = new Date().toISOString();
        this.setSlotStatus(slot, "running");
        this.emit({ type: "turn_start", sessionId, turnId: slot.activeTurnId });
        this.emitSessionUpdated(slot);
        break;
      }

      case "message_update": {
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
        const toolView = slot.activeTools.get(event.toolCallId);
        if (toolView) {
          toolView.output = summary;
          toolView.status = event.isError ? "error" : "completed";
          toolView.durationMs = event.durationMs;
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
        const finishedTurnId = slot.activeTurnId;
        this.resetSlotTurn(slot);
        slot.approval.denyAll("deny");
        slot.updatedAt = new Date().toISOString();
        slot.messageCount = slot.session.messages.length;
        slot.diskPath = slot.sessionManager.getSessionFile() ?? slot.diskPath;
        if (sessionId !== this.activeSessionId) {
          this.meta.set(sessionId, { unread: true });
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

    const diskSessions = await this.listDiskSessions();
    const found = diskSessions.find((s) => s.id === sessionId);
    if (!found) {
      throw new AppError("NOT_FOUND", `Session not found: ${sessionId}`);
    }
    const manager = SessionManager.open(found.path, this.options.sessionsDir);
    return this.mountSlot(manager, {
      createdAt: found.created.toISOString(),
      updatedAt: found.modified.toISOString(),
      firstMessage: found.firstMessage,
      customTitle: manager.getSessionName() ?? found.name,
      messageCount: found.messageCount,
      diskPath: found.path,
    });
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
      activeModel: getSlotActiveModel(slot),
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

  private async createSessionSlot(input?: CreateSessionInput): Promise<{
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
    if (input?.groupId) {
      this.meta.set(slot.sessionId, { groupId: input.groupId });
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

  async createSession(input?: CreateSessionInput): Promise<{
    sessionId: string;
    session: SessionSummary;
  }> {
    const { slot, summary } = await this.createSessionSlot(input);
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
    const slot = this.slots.get(sessionId);
    const diskSessions = await this.listDiskSessions();
    const diskInfo = diskSessions.find((s) => s.id === sessionId);

    if (!slot && !diskInfo) {
      throw new AppError("NOT_FOUND", `Session not found: ${sessionId}`);
    }

    const filePath = diskInfo?.path ?? slot?.diskPath;
    if (slot) {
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
  }

  private isDuplicateRequest(slot: SessionSlot, id?: string): boolean {
    if (!id) return false;
    if (slot.seenRequestIds.has(id)) return true;
    slot.seenRequestIds.add(id);
    if (slot.seenRequestIds.size > REQUEST_ID_LIMIT) {
      const oldest = slot.seenRequestIds.values().next().value;
      if (oldest) slot.seenRequestIds.delete(oldest);
    }
    return false;
  }

  async send(input: SendInput, uiAction?: UiActionMeta): Promise<SendResult> {
    const slot = await this.ensureSlot(input.sessionId);
    if (this.isDuplicateRequest(slot, input.clientRequestId)) {
      return { accepted: false, dispatch: "duplicate" };
    }

    slot.activeCapabilities = input.capabilities;

    const cleanText = uiAction ? input.text : stripUiActionMarker(input.text);
    const attachmentNote =
      input.attachments && input.attachments.length > 0
        ? `\n\n[Attachments]\n${input.attachments.map((a) => `- ${sanitizeAttachmentName(a.name)} (${a.path})`).join("\n")}`
        : "";
    const marker = uiAction ? encodeUiActionMarker(uiAction) : "";
    const promptText = `${marker}${cleanText}${attachmentNote}`;

    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      text: `${cleanText}${attachmentNote}`,
      uiAction,
      timestamp: new Date().toISOString(),
    };

    if (!slot.firstMessage && !uiAction) {
      slot.firstMessage = cleanText;
    }
    slot.updatedAt = userMessage.timestamp;
    slot.messageCount += 1;
    slot.lastError = undefined;
    if (this.meta.get(slot.sessionId).archived) {
      this.meta.set(slot.sessionId, { archived: false });
    }

    if (slot.session.isStreaming) {
      if (input.mode === "follow_up") {
        await slot.session.followUp(promptText);
        this.emit({ type: "user_message", sessionId: slot.sessionId, message: userMessage });
        this.emitSessionUpdated(slot);
        return { accepted: true, dispatch: "queued" };
      }
      await slot.session.steer(promptText);
      this.emit({ type: "user_message", sessionId: slot.sessionId, message: userMessage });
      this.emitSessionUpdated(slot);
      return { accepted: true, dispatch: "steered" };
    }

    this.emit({ type: "user_message", sessionId: slot.sessionId, message: userMessage });
    this.emitSessionUpdated(slot);
    void slot.session.prompt(promptText).catch((err: unknown) => {
      const message = toErrorMessage(err);
      slot.lastError = message;
      this.emit({ type: "error", sessionId: slot.sessionId, code: "prompt_failed", message });
      this.setSlotStatus(slot, "idle");
      this.emitSessionUpdated(slot);
    });

    return { accepted: true, dispatch: "started" };
  }

  async submitAction(input: ActionInput): Promise<ActionResult> {
    if (input.kind === "approval") {
      if (input.sessionId) {
        const slot = this.slots.get(input.sessionId);
        if (!slot) return { ok: false };
        const ok = slot.approval.resolve(input.id, input.payload.decision);
        return { ok, dispatch: ok ? "resolved" : undefined };
      }
      // Search active session first, then any warm background session.
      const active = this.slots.get(this.activeSessionId);
      if (active?.approval.resolve(input.id, input.payload.decision)) {
        return { ok: true, dispatch: "resolved" };
      }
      for (const slot of this.slots.values()) {
        if (slot.sessionId === this.activeSessionId) continue;
        if (slot.approval.resolve(input.id, input.payload.decision)) {
          return { ok: true, dispatch: "resolved" };
        }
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
    );

    return { ok: res.accepted || res.dispatch === "duplicate", dispatch: res.dispatch };
  }

  async stop(sessionId?: string): Promise<void> {
    const slot = sessionId ? this.slots.get(sessionId) : this.getActiveSlot();
    if (!slot) return;
    slot.approval.denyAll("deny");
    await slot.session.abort();
  }

  async reset(): Promise<{ sessionId: string }> {
    const { slot } = await this.createSessionSlot();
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

  subscribe(afterSeq: number | undefined, signal?: AbortSignal): AsyncGenerator<CocoEvent> {
    return this.events.subscribe(afterSeq, signal);
  }

  async dispose(): Promise<void> {
    for (const slot of this.slots.values()) {
      slot.approval.denyAll("deny");
      slot.unsubscribe();
      slot.session.dispose();
    }
    this.slots.clear();
    await this.meta.flush();
    await this.options.modelRuntime.dispose();
  }
}
