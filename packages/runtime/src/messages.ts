import type { OpenUIComponentCatalogEntry } from "@coco/openui-catalog";
import { DEFAULT_INLINE_TEXT_LEN, MAX_ATTACHMENT_NAME_LEN } from "./constants.js";
import type { ChatMessage, ToolCallView, UiActionMeta } from "./rpc/types.js";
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

export function encodeUiActionMarker(uiAction: UiActionMeta): string {
  const safeJson = JSON.stringify(uiAction).replaceAll("-->", "--\\u003e");
  return `<!-- coco:ui_action:${safeJson} -->\n`;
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
        if (thinking) {
          currentAssistant.thinking = (currentAssistant.thinking ?? "") + thinking;
        }
        if (toolCalls.length > 0) {
          currentAssistant.toolCalls = [...(currentAssistant.toolCalls ?? []), ...toolCalls];
        }
        currentAssistant.timestamp = ts;
      } else {
        const assistantMessage: ChatMessage = {
          id,
          role: "assistant",
          text,
          thinking: thinking || undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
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
