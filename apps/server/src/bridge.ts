import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentSession,
  type AgentSessionEvent,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  type ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { createApprovalController } from "./approval.js";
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
  ModelInfo,
  SelectModelInput,
  SendInput,
  SendResult,
  SessionStatus,
  ToolCallView,
  UiActionMeta,
} from "./rpc/types.js";

const EVENT_BUFFER_LIMIT = 500;
const REQUEST_ID_LIMIT = 200;

type RawEventPayload = {
  [K in CocoEvent["type"]]: Omit<Extract<CocoEvent, { type: K }>, "seq" | "ts">;
}[CocoEvent["type"]];

export interface CocoBridgeOptions {
  workspaceDir: string;
  agentDir: string;
  sessionsDir: string;
  modelRuntime: ModelRuntime;
  approvalTimeoutMs: number;
}

/**
 * Thin Web facade over a single persistent Pi `AgentSession`.
 * Delegates loop, storage, compaction, skills, queueing, and models to Pi.
 */
export class CocoBridge {
  private readonly options: CocoBridgeOptions;
  private readonly approval;
  private readonly seenRequestIds = new Set<string>();
  private readonly events = new EventStream<CocoEvent>({
    limit: EVENT_BUFFER_LIMIT,
    createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
  });

  private session!: AgentSession;
  private unsubscribeSession: (() => void) | null = null;
  private status: SessionStatus = "idle";
  private activeTurnId = "";
  private activeTurnText = "";
  private activeTurnThinking = "";
  private activeTools = new Map<string, ToolCallView>();
  private activeCapabilities: ClientCapabilities = { genui: "none" };

  private constructor(options: CocoBridgeOptions) {
    this.options = options;
    this.approval = createApprovalController({
      timeoutMs: options.approvalTimeoutMs,
      getActiveTurnId: () => this.activeTurnId || "pending",
      onRequired: (record) => {
        this.setStatus("waiting_approval");
        this.emit({ type: "approval_required", approval: record });
      },
      onResolved: (approvalId, decision) => {
        this.emit({ type: "approval_resolved", approvalId, decision });
        if (this.approval.getPending().length === 0 && this.session?.isStreaming) {
          this.setStatus("running");
        } else if (this.approval.getPending().length === 0) {
          this.setStatus("idle");
        }
      },
    });
  }

  static async create(options: CocoBridgeOptions): Promise<CocoBridge> {
    const bridge = new CocoBridge(options);
    const sessionManager = SessionManager.continueRecent(options.workspaceDir, options.sessionsDir);
    await bridge.mountSession(sessionManager);
    return bridge;
  }

  private createClientContextExtension(): ExtensionFactory {
    const openuiSkillPath = join(this.options.agentDir, "skills", "openui", "SKILL.md");

    return (pi) => {
      pi.on("before_agent_start", async (event) => {
        if (this.activeCapabilities.genui === "openui" && existsSync(openuiSkillPath)) {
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

  private async mountSession(sessionManager: SessionManager): Promise<void> {
    const resourceLoader = new DefaultResourceLoader({
      cwd: this.options.workspaceDir,
      agentDir: this.options.agentDir,
      extensionFactories: [this.approval.extension, this.createClientContextExtension()],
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

    this.unsubscribeSession?.();
    this.session = session;
    this.unsubscribeSession = session.subscribe((event) => this.handleSessionEvent(event));
  }

  private emit(payload: RawEventPayload): CocoEvent {
    return this.events.emit((seq, ts) => ({ ...payload, seq, ts }) as CocoEvent);
  }

  private setStatus(next: SessionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.emit({ type: "session_status", status: next });
  }

  private resetActiveTurn(): void {
    this.activeTurnId = "";
    this.activeTurnText = "";
    this.activeTurnThinking = "";
    this.activeTools.clear();
  }

  private handleSessionEvent(event: AgentSessionEvent): void {
    switch (event.type) {
      case "agent_start": {
        this.resetActiveTurn();
        this.activeTurnId = randomUUID();
        this.setStatus("running");
        this.emit({ type: "turn_start", turnId: this.activeTurnId });
        break;
      }

      case "message_update": {
        const sub = event.assistantMessageEvent;
        if (sub.type === "text_delta") {
          this.activeTurnText += sub.delta;
          this.emit({ type: "text_delta", turnId: this.activeTurnId, delta: sub.delta });
        } else if (sub.type === "thinking_delta") {
          this.activeTurnThinking += sub.delta;
          this.emit({ type: "thinking_delta", turnId: this.activeTurnId, delta: sub.delta });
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
        this.activeTools.set(event.toolCallId, toolView);
        this.emit({
          type: "tool_start",
          turnId: this.activeTurnId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          argsSummary: toolView.argsSummary,
        });
        break;
      }

      case "tool_execution_update": {
        const delta = extractTextContent(event.partialResult?.content ?? event.partialResult);
        if (!delta) break;
        const toolView = this.activeTools.get(event.toolCallId);
        if (toolView) toolView.output = delta.slice(0, 4000);
        this.emit({
          type: "tool_update",
          turnId: this.activeTurnId,
          toolCallId: event.toolCallId,
          outputDelta: delta.slice(0, 4000),
        });
        break;
      }

      case "tool_execution_end": {
        const summary = extractTextContent(event.result?.content ?? event.result).slice(0, 4000);
        const toolView = this.activeTools.get(event.toolCallId);
        if (toolView) {
          toolView.output = summary;
          toolView.status = event.isError ? "error" : "completed";
          toolView.durationMs = event.durationMs;
        }
        this.emit({
          type: "tool_end",
          turnId: this.activeTurnId,
          toolCallId: event.toolCallId,
          isError: event.isError,
          resultSummary: summary,
          durationMs: event.durationMs,
        });
        break;
      }

      case "agent_settled": {
        const finishedTurnId = this.activeTurnId;
        this.resetActiveTurn();
        this.approval.denyAll("deny");
        this.setStatus("idle");
        this.emit({
          type: "turn_end",
          turnId: finishedTurnId,
          stopReason: event.aborted ? "aborted" : "completed",
        });
        break;
      }

      case "thinking_level_changed": {
        const model = this.session.model;
        if (model) {
          this.emit({
            type: "model_changed",
            provider: model.provider,
            modelId: model.id,
            thinkingLevel: event.level,
          });
        }
        break;
      }

      default:
        break;
    }
  }

  private getActiveModel(): ActiveModel | null {
    const model = this.session?.model;
    if (!model) return null;
    return {
      provider: model.provider,
      modelId: model.id,
      thinkingLevel: this.session.thinkingLevel,
    };
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  getSnapshot(): CocoSnapshot {
    return {
      sessionId: this.session.sessionId,
      status: this.status,
      messages: normalizeMessages(this.session.messages),
      activeTurnId: this.activeTurnId || undefined,
      activeTurnText: this.activeTurnText,
      activeTurnThinking: this.activeTurnThinking,
      activeTools: [...this.activeTools.values()],
      pendingApprovals: this.approval.getPending(),
      activeModel: this.getActiveModel(),
      lastSeq: this.events.lastSeq,
    };
  }

  private isDuplicateRequest(id?: string): boolean {
    if (!id) return false;
    if (this.seenRequestIds.has(id)) return true;
    this.seenRequestIds.add(id);
    if (this.seenRequestIds.size > REQUEST_ID_LIMIT) {
      const oldest = this.seenRequestIds.values().next().value;
      if (oldest) this.seenRequestIds.delete(oldest);
    }
    return false;
  }

  async send(input: SendInput, uiAction?: UiActionMeta): Promise<SendResult> {
    if (this.isDuplicateRequest(input.clientRequestId)) {
      return { accepted: false, dispatch: "duplicate" };
    }

    this.activeCapabilities = input.capabilities;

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

    if (this.session.isStreaming) {
      if (input.mode === "follow_up") {
        await this.session.followUp(promptText);
        this.emit({ type: "user_message", message: userMessage });
        return { accepted: true, dispatch: "queued" };
      }
      await this.session.steer(promptText);
      this.emit({ type: "user_message", message: userMessage });
      return { accepted: true, dispatch: "steered" };
    }

    this.emit({ type: "user_message", message: userMessage });
    void this.session.prompt(promptText).catch((err: unknown) => {
      this.emit({ type: "error", code: "prompt_failed", message: toErrorMessage(err) });
      this.setStatus("idle");
    });

    return { accepted: true, dispatch: "started" };
  }

  async submitAction(input: ActionInput): Promise<ActionResult> {
    if (input.kind === "approval") {
      const ok = this.approval.resolve(input.id, input.payload.decision);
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
        text: summaryLines.join("\n"),
        mode: "auto",
        capabilities: input.capabilities,
        clientRequestId: `ui:${input.id}`,
      },
      uiAction,
    );

    return { ok: res.accepted || res.dispatch === "duplicate", dispatch: res.dispatch };
  }

  async stop(): Promise<void> {
    this.approval.denyAll("deny");
    await this.session.abort();
  }

  async reset(): Promise<{ sessionId: string }> {
    const prevModel = this.session.model;
    const prevThinking = this.session.thinkingLevel;

    this.approval.denyAll("deny");
    if (this.session.isStreaming) {
      await this.session.abort();
    }

    const oldSession = this.session;
    const nextManager = SessionManager.create(this.options.workspaceDir, this.options.sessionsDir);
    await this.mountSession(nextManager);
    oldSession.dispose();

    if (
      prevModel &&
      prevModel.provider === ALLOWED_PROVIDER_ID &&
      this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID)
    ) {
      await this.session.setModel(prevModel);
      this.session.setThinkingLevel(prevThinking);
    }

    this.resetActiveTurn();
    this.events.clearBuffer();
    this.status = "idle";
    this.emit({ type: "session_reset", sessionId: this.session.sessionId });

    return { sessionId: this.session.sessionId };
  }

  async syncModelAfterAuthChange(providerId: string): Promise<void> {
    if (providerId !== ALLOWED_PROVIDER_ID) return;
    const current = this.session.model;
    const currentConfigured =
      current &&
      current.provider === ALLOWED_PROVIDER_ID &&
      this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID);

    if (!currentConfigured && this.options.modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID)) {
      const candidate = this.options.modelRuntime.getModels(ALLOWED_PROVIDER_ID)[0];
      if (candidate) {
        await this.session.setModel(candidate);
        this.emit({
          type: "model_changed",
          provider: candidate.provider,
          modelId: candidate.id,
          thinkingLevel: this.session.thinkingLevel,
        });
      }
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

    await this.session.setModel(model);
    if (input.thinkingLevel) {
      this.session.setThinkingLevel(input.thinkingLevel);
    }

    const active: ActiveModel = {
      provider: model.provider,
      modelId: model.id,
      thinkingLevel: this.session.thinkingLevel,
    };
    this.emit({
      type: "model_changed",
      provider: active.provider,
      modelId: active.modelId,
      thinkingLevel: active.thinkingLevel,
    });
    return active;
  }

  subscribe(afterSeq: number | undefined, signal?: AbortSignal): AsyncGenerator<CocoEvent> {
    return this.events.subscribe(afterSeq, signal);
  }

  async dispose(): Promise<void> {
    this.approval.denyAll("deny");
    this.unsubscribeSession?.();
    this.unsubscribeSession = null;
    this.session?.dispose();
    await this.options.modelRuntime.dispose();
  }
}
