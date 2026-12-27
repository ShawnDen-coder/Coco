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
import type {
  ActionInput,
  ActiveModel,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ModelInfo,
  SelectModelInput,
  SendInput,
  SessionStatus,
  ToolCallView,
  UiActionMeta,
} from "./rpc/types.js";

const EVENT_BUFFER_LIMIT = 500;
const REQUEST_ID_LIMIT = 200;
const MAX_ATTACHMENT_NAME_LEN = 120;
const UI_ACTION_MARKER_RE = /^<!-- coco:ui_action:(\{[^\n]+\}) -->\n?/;

export function sanitizeAttachmentName(name: string): string {
  let out = "";
  let lastSpace = false;
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (!lastSpace) {
        out += " ";
        lastSpace = true;
      }
    } else {
      out += name[i];
      lastSpace = false;
    }
  }
  return out.trim().slice(0, MAX_ATTACHMENT_NAME_LEN);
}

export function stripUiActionMarker(rawText: string): string {
  return rawText.replace(UI_ACTION_MARKER_RE, "");
}

export function encodeUiActionMarker(uiAction: UiActionMeta): string {
  const safeJson = JSON.stringify(uiAction).replaceAll("-->", "--\\u003e");
  return `<!-- coco:ui_action:${safeJson} -->\n`;
}

type EventListener = (event: CocoEvent) => void;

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

function summarizeArgs(args: unknown): string {
  if (args == null) return "";
  if (typeof args === "string") return args.slice(0, 400);
  if (typeof args === "object") {
    const obj = args as Record<string, unknown>;
    if (typeof obj.command === "string") return obj.command.slice(0, 400);
    if (typeof obj.path === "string") return obj.path;
    try {
      return JSON.stringify(obj).slice(0, 400);
    } catch {
      return String(obj).slice(0, 400);
    }
  }
  return String(args).slice(0, 400);
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (part && typeof part === "object") {
        const p = part as Record<string, unknown>;
        if (p.type === "text" && typeof p.text === "string") return p.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function parseUiActionMarker(rawText: string): { text: string; uiAction?: UiActionMeta } {
  const match = rawText.match(UI_ACTION_MARKER_RE);
  if (!match?.[1]) return { text: rawText };
  try {
    const parsed = JSON.parse(match[1]) as UiActionMeta;
    return {
      text: rawText.slice(match[0].length),
      uiAction: parsed,
    };
  } catch {
    return { text: rawText };
  }
}

export function normalizeMessages(rawMessages: readonly unknown[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const toolIndex = new Map<string, ToolCallView>();

  rawMessages.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const msg = raw as Record<string, unknown>;
    const role = msg.role;
    const ts =
      typeof msg.timestamp === "number"
        ? new Date(msg.timestamp).toISOString()
        : new Date().toISOString();
    const id = typeof msg.id === "string" ? msg.id : `msg-${idx}`;

    if (role === "user") {
      const rawText = extractTextFromContent(msg.content);
      const { text, uiAction } = parseUiActionMarker(rawText);
      messages.push({ id, role: "user", text, uiAction, timestamp: ts });
      return;
    }

    if (role === "assistant") {
      const parts = Array.isArray(msg.content) ? msg.content : [];
      let text = "";
      let thinking = "";
      const toolCalls: ToolCallView[] = [];

      for (const part of parts) {
        if (!part || typeof part !== "object") continue;
        const p = part as Record<string, unknown>;
        if (p.type === "text" && typeof p.text === "string") {
          text += p.text;
        } else if (p.type === "thinking" && typeof p.thinking === "string") {
          thinking += p.thinking;
        } else if (
          p.type === "toolCall" &&
          typeof p.id === "string" &&
          typeof p.name === "string"
        ) {
          const view: ToolCallView = {
            toolCallId: p.id,
            toolName: p.name,
            argsSummary: summarizeArgs(p.arguments),
            output: "",
            status: "completed",
          };
          toolCalls.push(view);
          toolIndex.set(p.id, view);
        }
      }

      messages.push({
        id,
        role: "assistant",
        text,
        thinking: thinking || undefined,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        timestamp: ts,
      });
      return;
    }

    if (role === "toolResult" && typeof msg.toolCallId === "string") {
      const target = toolIndex.get(msg.toolCallId);
      if (target) {
        target.output = extractTextFromContent(msg.content).slice(0, 4000);
        target.status = msg.isError ? "error" : "completed";
      }
    }
  });

  return messages;
}

export class CocoBridge {
  private readonly options: CocoBridgeOptions;
  private readonly approval;
  private readonly listeners = new Set<EventListener>();
  private readonly seenRequestIds = new Set<string>();
  private readonly eventBuffer: CocoEvent[] = [];

  private session!: AgentSession;
  private unsubscribeSession: (() => void) | null = null;
  private seq = 0;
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
    const event = {
      ...payload,
      seq: ++this.seq,
      ts: new Date().toISOString(),
    } as CocoEvent;

    this.eventBuffer.push(event);
    if (this.eventBuffer.length > EVENT_BUFFER_LIMIT) {
      this.eventBuffer.shift();
    }

    for (const listener of this.listeners) {
      listener(event);
    }
    return event;
  }

  private setStatus(next: SessionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.emit({ type: "session_status", status: next });
  }

  private handleSessionEvent(event: AgentSessionEvent): void {
    switch (event.type) {
      case "agent_start": {
        this.activeTurnId = randomUUID();
        this.activeTurnText = "";
        this.activeTurnThinking = "";
        this.activeTools.clear();
        this.setStatus("running");
        this.emit({ type: "turn_start", turnId: this.activeTurnId });
        break;
      }

      case "message_update": {
        const sub = event.assistantMessageEvent;
        if (sub.type === "text_delta") {
          this.activeTurnText += sub.delta;
          this.emit({
            type: "text_delta",
            turnId: this.activeTurnId,
            delta: sub.delta,
          });
        } else if (sub.type === "thinking_delta") {
          this.activeTurnThinking += sub.delta;
          this.emit({
            type: "thinking_delta",
            turnId: this.activeTurnId,
            delta: sub.delta,
          });
        }
        break;
      }

      case "tool_execution_start": {
        const toolView: ToolCallView = {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          argsSummary: summarizeArgs(event.args),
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
        const delta = extractTextFromContent(event.partialResult?.content ?? event.partialResult);
        if (!delta) break;
        const toolView = this.activeTools.get(event.toolCallId);
        if (toolView) {
          toolView.output = delta.slice(0, 4000);
        }
        this.emit({
          type: "tool_update",
          turnId: this.activeTurnId,
          toolCallId: event.toolCallId,
          outputDelta: delta.slice(0, 4000),
        });
        break;
      }

      case "tool_execution_end": {
        const summary = extractTextFromContent(event.result?.content ?? event.result).slice(
          0,
          4000,
        );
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
        this.activeTurnId = "";
        this.activeTurnText = "";
        this.activeTurnThinking = "";
        this.activeTools.clear();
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
      lastSeq: this.seq,
    };
  }

  private recordRequestId(id?: string): boolean {
    if (!id) return false;
    if (this.seenRequestIds.has(id)) return true;
    this.seenRequestIds.add(id);
    if (this.seenRequestIds.size > REQUEST_ID_LIMIT) {
      const oldest = this.seenRequestIds.values().next().value;
      if (oldest) this.seenRequestIds.delete(oldest);
    }
    return false;
  }

  async send(
    input: SendInput,
    uiAction?: UiActionMeta,
  ): Promise<{ accepted: boolean; dispatch: "started" | "steered" | "queued" | "duplicate" }> {
    if (this.recordRequestId(input.clientRequestId)) {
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

    // Run turn asynchronously so HTTP returns immediately; client follows SSE stream.
    void this.session.prompt(promptText).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: "error", code: "prompt_failed", message });
      this.setStatus("idle");
    });

    return { accepted: true, dispatch: "started" };
  }

  async submitAction(input: ActionInput): Promise<{
    ok: boolean;
    dispatch?: "resolved" | "started" | "steered" | "queued" | "duplicate";
  }> {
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

    if (prevModel && this.options.modelRuntime.hasConfiguredAuth(prevModel.provider)) {
      await this.session.setModel(prevModel);
      this.session.setThinkingLevel(prevThinking);
    }

    this.activeTurnId = "";
    this.activeTurnText = "";
    this.activeTurnThinking = "";
    this.activeTools.clear();
    this.eventBuffer.length = 0;
    // Keep `this.seq` strictly monotonic so already-connected SSE clients never drop session_reset.
    this.status = "idle";
    this.emit({ type: "session_reset", sessionId: this.session.sessionId });

    return { sessionId: this.session.sessionId };
  }

  async syncModelAfterAuthChange(providerId: string): Promise<void> {
    const current = this.session.model;
    const currentConfigured =
      current &&
      current.provider !== "unknown" &&
      this.options.modelRuntime.hasConfiguredAuth(current.provider);

    if (!currentConfigured && this.options.modelRuntime.hasConfiguredAuth(providerId)) {
      const candidate = this.options.modelRuntime.getModels(providerId)[0];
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
    const models = this.options.modelRuntime.getModels();
    return models
      .map((model) => ({
        provider: model.provider,
        modelId: model.id,
        label: model.name || `${model.provider}/${model.id}`,
        configured: this.options.modelRuntime.hasConfiguredAuth(model.provider),
        supportsThinking: Boolean(model.reasoning),
      }))
      .sort((a, b) => {
        if (a.configured !== b.configured) return a.configured ? -1 : 1;
        return a.label.localeCompare(b.label);
      });
  }

  async selectModel(input: SelectModelInput): Promise<ActiveModel> {
    const model = this.options.modelRuntime
      .getModels(input.provider)
      .find((m) => m.id === input.modelId);
    if (!model) {
      throw new Error(`Model not found: ${input.provider}/${input.modelId}`);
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

  async *subscribe(afterSeq: number | undefined, signal?: AbortSignal): AsyncGenerator<CocoEvent> {
    const baselineSeq = this.seq;
    const oldestSeq = this.eventBuffer[0]?.seq ?? baselineSeq + 1;
    if (afterSeq !== undefined && afterSeq > 0 && afterSeq < oldestSeq - 1) {
      yield {
        seq: baselineSeq,
        ts: new Date().toISOString(),
        type: "resync_required",
      };
    } else if (afterSeq !== undefined) {
      for (const ev of this.eventBuffer) {
        if (ev.seq > afterSeq) {
          yield ev;
        }
      }
    }

    const queue: CocoEvent[] = [];
    let notify: (() => void) | null = null;

    const listener: EventListener = (ev) => {
      if (ev.seq <= baselineSeq) return;
      queue.push(ev);
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };

    this.listeners.add(listener);
    const onAbort = () => {
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      while (!signal?.aborted) {
        while (queue.length > 0) {
          const item = queue.shift();
          if (item) yield item;
        }
        if (signal?.aborted) break;
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      this.listeners.delete(listener);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async dispose(): Promise<void> {
    this.approval.denyAll("deny");
    this.unsubscribeSession?.();
    this.unsubscribeSession = null;
    this.session?.dispose();
    await this.options.modelRuntime.dispose();
  }
}
