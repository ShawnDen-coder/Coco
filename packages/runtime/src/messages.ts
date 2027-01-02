import type { OpenUIComponentCatalogEntry } from "@coco/openui-catalog";
import { DEFAULT_INLINE_TEXT_LEN, MAX_ATTACHMENT_NAME_LEN } from "./constants.js";
import { MAX_QUOTES_PER_MESSAGE, MessageQuoteSchema } from "./rpc/schemas/chat.js";
import type {
  ChatMessage,
  MessageQuote,
  ToolCallView,
  TurnMeta,
  TurnUsage,
  UiActionMeta,
} from "./rpc/types.js";
import {
  type PlanStep,
  PlanStepSchema,
  type StepOutcome,
  type ToolUiHint,
  ToolUiHintSchema,
} from "./types/primitives.js";
import { stripControlChars } from "./utils.js";

const PlanStepsSchema = PlanStepSchema.array().min(1).max(24);

export interface ToolResultMetadata {
  dataRef?: string;
  hasMore?: boolean;
  outcome?: StepOutcome;
  recoveryHint?: string;
  uiHint?: ToolUiHint;
  steps?: PlanStep[];
}

export function extractToolResultMetadata(rawDetails: unknown): ToolResultMetadata {
  if (!rawDetails || typeof rawDetails !== "object") return {};
  const details = rawDetails as Record<string, unknown>;
  const meta: ToolResultMetadata = {};
  if (typeof details.dataRef === "string") meta.dataRef = details.dataRef;
  if (typeof details.hasMore === "boolean") meta.hasMore = details.hasMore;
  if (
    details.outcome === "confirmed" ||
    details.outcome === "rejected" ||
    details.outcome === "unknown"
  ) {
    meta.outcome = details.outcome;
  }
  if (typeof details.recoveryHint === "string") {
    meta.recoveryHint = details.recoveryHint.slice(0, DEFAULT_INLINE_TEXT_LEN);
  }
  if (details.uiHint && typeof details.uiHint === "object") {
    const parsedHint = ToolUiHintSchema.safeParse(details.uiHint);
    if (parsedHint.success) meta.uiHint = parsedHint.data;
  }
  if (Array.isArray(details.steps)) {
    const parsedSteps = PlanStepsSchema.safeParse(details.steps);
    if (parsedSteps.success) meta.steps = parsedSteps.data;
  }
  return meta;
}

const UI_ACTION_MARKER_RE = /^<!-- coco:ui_action:(\{[^\n]+\}) -->\n?/;
const MESSAGE_QUOTES_MARKER_RE = /^<!-- coco:quotes:(\[[^\n]+\]) -->\n?/;
const MESSAGE_QUOTES_PROMPT_BLOCK_RE = /\n*<coco_quotes>[\s\S]*?<\/coco_quotes>\s*$/;

export function sanitizeAttachmentName(name: string): string {
  return stripControlChars(name, {
    maxLength: MAX_ATTACHMENT_NAME_LEN,
    replaceWithSpace: true,
  });
}

export function stripUiActionMarker(rawText: string): string {
  let out = rawText;
  while (UI_ACTION_MARKER_RE.test(out)) {
    out = out.replace(UI_ACTION_MARKER_RE, "");
  }
  return out;
}

export function stripMessageQuotesMarker(rawText: string): string {
  let out = rawText;
  while (MESSAGE_QUOTES_MARKER_RE.test(out)) {
    out = out.replace(MESSAGE_QUOTES_MARKER_RE, "");
  }
  return out;
}

export function stripMessageMarkers(rawText: string): string {
  let out = rawText;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = stripUiActionMarker(stripMessageQuotesMarker(out));
  }
  return out;
}

export function encodeUiActionMarker(uiAction: UiActionMeta): string {
  const safeJson = JSON.stringify(uiAction).replaceAll("-->", "--\\u003e");
  return `<!-- coco:ui_action:${safeJson} -->\n`;
}

export function encodeMessageQuotesMarker(quotes: readonly MessageQuote[]): string {
  if (quotes.length === 0) return "";
  const safeJson = JSON.stringify(quotes.slice(0, MAX_QUOTES_PER_MESSAGE)).replaceAll(
    "-->",
    "--\\u003e",
  );
  return `<!-- coco:quotes:${safeJson} -->\n`;
}

export function formatMessageQuotesPrompt(quotes: readonly MessageQuote[]): string {
  if (quotes.length === 0) return "";
  const blocks = quotes.map((quote, idx) => {
    const speaker = quote.role === "user" ? "User" : "Assistant";
    const body = quote.text
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    return `[Quote ${idx + 1} · ${speaker} (${quote.sourceMessageId})]\n${body}`;
  });
  return `\n\n<coco_quotes>\n${blocks.join("\n\n")}\n</coco_quotes>`;
}

export function stripMessageQuotesPromptBlock(rawText: string): string {
  return rawText.replace(MESSAGE_QUOTES_PROMPT_BLOCK_RE, "");
}

function isValidUiActionMeta(value: unknown): value is UiActionMeta {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    typeof candidate.actionType === "string" &&
    candidate.actionType.length > 0 &&
    (candidate.label === undefined || typeof candidate.label === "string")
  );
}

export function parseUiActionMarker(rawText: string): { text: string; uiAction?: UiActionMeta } {
  const match = rawText.match(UI_ACTION_MARKER_RE);
  if (!match?.[1]) return { text: rawText };
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!isValidUiActionMeta(parsed)) {
      return { text: rawText };
    }
    return {
      text: rawText.slice(match[0].length),
      uiAction: parsed,
    };
  } catch {
    return { text: rawText };
  }
}

export function parseMessageQuotesMarker(rawText: string): {
  text: string;
  quotes?: MessageQuote[];
} {
  const match = rawText.match(MESSAGE_QUOTES_MARKER_RE);
  if (!match?.[1]) return { text: rawText };
  try {
    const parsed: unknown = JSON.parse(match[1]);
    const checked = MessageQuoteSchema.array().min(1).max(MAX_QUOTES_PER_MESSAGE).safeParse(parsed);
    if (!checked.success) return { text: rawText };
    const withoutMarker = rawText.slice(match[0].length);
    return {
      text: stripMessageQuotesPromptBlock(withoutMarker),
      quotes: checked.data,
    };
  } catch {
    return { text: rawText };
  }
}

export function parseUserMessageMarkers(rawText: string): {
  text: string;
  uiAction?: UiActionMeta;
  quotes?: MessageQuote[];
} {
  let text = rawText;
  let uiAction: UiActionMeta | undefined;
  let quotes: MessageQuote[] | undefined;

  for (let i = 0; i < 2; i += 1) {
    const parsedUi = uiAction ? { text } : parseUiActionMarker(text);
    if (parsedUi.uiAction) {
      uiAction = parsedUi.uiAction;
      text = parsedUi.text;
      continue;
    }
    const parsedQuotes = quotes ? { text } : parseMessageQuotesMarker(text);
    if (parsedQuotes.quotes) {
      quotes = parsedQuotes.quotes;
      text = parsedQuotes.text;
      continue;
    }
    break;
  }

  return { text, uiAction, quotes };
}

export function summarizeToolArgs(args: unknown): string {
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

export function extractTextContent(content: unknown): string {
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

function readTurnUsage(raw: unknown): TurnUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  const input = typeof u.input === "number" && Number.isFinite(u.input) ? Math.max(0, u.input) : 0;
  const output =
    typeof u.output === "number" && Number.isFinite(u.output) ? Math.max(0, u.output) : 0;
  const reasoning =
    typeof u.reasoning === "number" && Number.isFinite(u.reasoning)
      ? Math.max(0, u.reasoning)
      : undefined;
  const cacheRead =
    typeof u.cacheRead === "number" && Number.isFinite(u.cacheRead)
      ? Math.max(0, u.cacheRead)
      : undefined;
  const cacheWrite =
    typeof u.cacheWrite === "number" && Number.isFinite(u.cacheWrite)
      ? Math.max(0, u.cacheWrite)
      : undefined;
  const costObj = u.cost && typeof u.cost === "object" ? (u.cost as Record<string, unknown>) : null;
  const costTotal =
    costObj && typeof costObj.total === "number" && Number.isFinite(costObj.total)
      ? Math.max(0, costObj.total)
      : undefined;
  const costFromProvider =
    costObj && typeof costObj.totalFromProvider === "boolean"
      ? costObj.totalFromProvider
      : undefined;
  if (!input && !output && !cacheRead && !cacheWrite && reasoning === undefined && !costTotal) {
    return undefined;
  }
  return {
    input,
    output,
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(cacheRead !== undefined ? { cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWrite } : {}),
    ...(costTotal !== undefined ? { costTotal } : {}),
    ...(costFromProvider !== undefined ? { costFromProvider } : {}),
  };
}

function mergeTurnUsage(a: TurnUsage | undefined, b: TurnUsage | undefined): TurnUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const reasoning =
    a.reasoning !== undefined || b.reasoning !== undefined
      ? (a.reasoning ?? 0) + (b.reasoning ?? 0)
      : undefined;
  const cacheRead =
    a.cacheRead !== undefined || b.cacheRead !== undefined
      ? (a.cacheRead ?? 0) + (b.cacheRead ?? 0)
      : undefined;
  const cacheWrite =
    a.cacheWrite !== undefined || b.cacheWrite !== undefined
      ? (a.cacheWrite ?? 0) + (b.cacheWrite ?? 0)
      : undefined;
  const costTotal =
    a.costTotal !== undefined || b.costTotal !== undefined
      ? (a.costTotal ?? 0) + (b.costTotal ?? 0)
      : undefined;
  const costFromProvider =
    a.costFromProvider !== undefined && b.costFromProvider !== undefined
      ? a.costFromProvider && b.costFromProvider
      : (a.costFromProvider ?? b.costFromProvider);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(cacheRead !== undefined ? { cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWrite } : {}),
    ...(costTotal !== undefined ? { costTotal } : {}),
    ...(costFromProvider !== undefined ? { costFromProvider } : {}),
  };
}

function extractTurnMeta(msg: Record<string, unknown>, ts: string): TurnMeta | undefined {
  const provider = typeof msg.provider === "string" ? msg.provider : undefined;
  const modelId = typeof msg.model === "string" ? msg.model : undefined;
  const thinkingLevel =
    typeof msg.thinkingLevel === "string"
      ? msg.thinkingLevel
      : typeof msg.providerThinkingLevel === "string"
        ? msg.providerThinkingLevel
        : undefined;
  const model =
    provider && modelId
      ? { provider, modelId, ...(thinkingLevel ? { thinkingLevel } : {}) }
      : undefined;
  const durationMs =
    typeof msg.durationMs === "number" && Number.isFinite(msg.durationMs) && msg.durationMs >= 0
      ? Math.round(msg.durationMs)
      : undefined;
  const startMs = typeof msg.timestamp === "number" ? msg.timestamp : undefined;
  const endedAt =
    startMs !== undefined && durationMs !== undefined
      ? new Date(startMs + durationMs).toISOString()
      : undefined;
  const usage = readTurnUsage(msg.usage);
  const stopReason = typeof msg.stopReason === "string" ? msg.stopReason : undefined;
  const outputTokensPerSec =
    usage && usage.output > 0 && durationMs && durationMs >= 200
      ? Math.round((usage.output / (durationMs / 1000)) * 10) / 10
      : undefined;

  if (!model && durationMs === undefined && !usage && !stopReason) return undefined;
  return {
    ...(model ? { model } : {}),
    startedAt: ts,
    ...(endedAt ? { endedAt } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(usage ? { usage } : {}),
    ...(outputTokensPerSec !== undefined ? { outputTokensPerSec } : {}),
    ...(stopReason ? { stopReason } : {}),
  };
}

function mergeTurnMeta(a: TurnMeta | undefined, b: TurnMeta | undefined): TurnMeta | undefined {
  if (!a) return b;
  if (!b) return a;
  const usage = mergeTurnUsage(a.usage, b.usage);
  const durationMs =
    a.durationMs !== undefined || b.durationMs !== undefined
      ? (a.durationMs ?? 0) + (b.durationMs ?? 0)
      : undefined;
  const outputTokensPerSec =
    usage && usage.output > 0 && durationMs && durationMs >= 200
      ? Math.round((usage.output / (durationMs / 1000)) * 10) / 10
      : undefined;
  return {
    model: b.model ?? a.model,
    startedAt: a.startedAt ?? b.startedAt,
    endedAt: b.endedAt ?? a.endedAt,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(usage ? { usage } : {}),
    ...(outputTokensPerSec !== undefined ? { outputTokensPerSec } : {}),
    stopReason: b.stopReason ?? a.stopReason,
  };
}

export function normalizeMessages(
  rawMessages: readonly unknown[],
  operations?: Pick<import("./domain/operations.js").OperationRegistry, "ownerOf" | "getMetadata">,
  widgets?: readonly OpenUIComponentCatalogEntry[],
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const toolIndex = new Map<string, ToolCallView>();
  const resolvedToolIds = new Set<string>();
  let currentAssistant: ChatMessage | null = null;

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
      currentAssistant = null;
      const rawText = extractTextContent(msg.content);
      const { text, uiAction, quotes } = parseUserMessageMarkers(rawText);
      messages.push({
        id,
        role: "user",
        text,
        ...(uiAction ? { uiAction } : {}),
        ...(quotes ? { quotes } : {}),
        timestamp: ts,
      });
      return;
    }

    if (role === "assistant") {
      const parts = Array.isArray(msg.content) ? msg.content : [];
      let text = "";
      let thinking = "";
      const toolCalls: ToolCallView[] = [];
      const turnMeta = extractTurnMeta(msg, ts);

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
            argsSummary: summarizeToolArgs(p.arguments),
            output: "",
            status: "error",
          };
          toolCalls.push(view);
          toolIndex.set(p.id, view);
        }
      }

      if (currentAssistant) {
        currentAssistant.text += text;
        currentAssistant.leafEntryId = id;
        if (thinking) {
          currentAssistant.thinking = (currentAssistant.thinking ?? "") + thinking;
        }
        if (toolCalls.length > 0) {
          currentAssistant.toolCalls = [...(currentAssistant.toolCalls ?? []), ...toolCalls];
        }
        const mergedMeta = mergeTurnMeta(currentAssistant.turnMeta, turnMeta);
        if (mergedMeta) currentAssistant.turnMeta = mergedMeta;
        currentAssistant.timestamp = ts;
      } else {
        const assistantMessage: ChatMessage = {
          id,
          leafEntryId: id,
          role: "assistant",
          text,
          thinking: thinking || undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          ...(turnMeta ? { turnMeta } : {}),
          timestamp: ts,
        };
        currentAssistant = assistantMessage;
        messages.push(assistantMessage);
      }
      return;
    }

    if (role === "toolResult" && typeof msg.toolCallId === "string") {
      const target = toolIndex.get(msg.toolCallId);
      if (target) {
        resolvedToolIds.add(msg.toolCallId);
        target.output = extractTextContent(msg.content).slice(0, 4000);
        target.status = msg.isError ? "error" : "completed";
        if (typeof msg.durationMs === "number") {
          target.durationMs = msg.durationMs;
        }
        const meta = extractToolResultMetadata(msg.details);
        if (meta.dataRef) target.dataRef = meta.dataRef;
        if (meta.hasMore !== undefined) target.hasMore = meta.hasMore;
        if (meta.outcome) target.outcome = meta.outcome;
        if (meta.recoveryHint) target.recoveryHint = meta.recoveryHint;
        if (meta.steps) target.steps = meta.steps;
        if (meta.uiHint) {
          const hint = meta.uiHint;
          // Legacy receipts had no owner. Only rebind them for display when both
          // the active registry and the original system agree; never rewrite Pi history.
          const op = hint.operationId;
          const owner = op && operations?.ownerOf(op);
          if (
            !hint.ownerId &&
            op &&
            owner &&
            owner === hint.system &&
            operations?.getMetadata(op)?.system === hint.system
          ) {
            hint.ownerId = owner;
            // Old receipts have no per-operation recommendation. Only an explicit
            // mapping can suppress a fallback, never an owner-wide match.
            hint.answerWidgets = widgets
              ?.filter((widget) => widget.ownerId === owner && widget.operations?.includes(op))
              .slice(0, 8)
              .map((widget) => widget.name);
          }
          target.uiHint = hint;
        }
      }
    }
  });

  // Mark orphaned tool calls without a persisted toolResult explicitly so restarts don't disguise them as completed.
  for (const [toolCallId, view] of toolIndex.entries()) {
    if (!resolvedToolIds.has(toolCallId) && !view.output) {
      view.output = "未找到执行结果（可能因中断未完成）";
    }
  }

  return messages;
}
