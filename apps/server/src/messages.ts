import type { ChatMessage, ToolCallView, UiActionMeta } from "./rpc/types.js";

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
        target.output = extractTextContent(msg.content).slice(0, 4000);
        target.status = msg.isError ? "error" : "completed";
      }
    }
  });

  return messages;
}
