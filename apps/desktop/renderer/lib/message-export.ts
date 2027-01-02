import type { ChatMessage } from "@/lib/orpc";

export const DEFAULT_CONTEXT_TOKEN_BUDGET = 32_000;

export interface ContextMarkdownOptions {
  includeThinking?: boolean;
  includeToolCalls?: boolean;
  maxTokens?: number;
}

export interface ContextMarkdownResult {
  markdown: string;
  estimatedTokens: number;
  trimmed: string[];
  overBudget: boolean;
}

/** Rough CJK-aware token estimate used for copy/fork budget hints. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
  }
  const rest = text.length - cjk;
  return Math.max(1, Math.ceil(cjk * 1.1 + rest / 3.8));
}

/** Formats a single message for clipboard copy while keeping raw Markdown/OpenUI fences intact. */
export function formatSingleMessageText(msg: ChatMessage): string {
  const parts: string[] = [];
  if (msg.quotes?.length) {
    for (const quote of msg.quotes) {
      const quoted = quote.text
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      parts.push(quoted);
    }
  }
  if (msg.text) parts.push(msg.text);
  return parts.join("\n\n").trim();
}

function renderMessageSection(
  msg: ChatMessage,
  opts: { includeThinking: boolean; includeToolCalls: boolean },
): string {
  const heading = msg.role === "user" ? "### 用户" : "### Coco";
  const blocks: string[] = [heading];

  if (msg.quotes?.length) {
    for (const quote of msg.quotes) {
      const label = quote.role === "user" ? "引用用户消息" : "引用 Coco 回复";
      blocks.push(
        `> **${label}**\n${quote.text
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}`,
      );
    }
  }

  if (opts.includeThinking && msg.thinking?.trim()) {
    blocks.push(`<details>\n<summary>思考过程</summary>\n\n${msg.thinking.trim()}\n\n</details>`);
  }

  if (opts.includeToolCalls && msg.toolCalls?.length) {
    const toolLines = msg.toolCalls.map((tool) => {
      const status =
        tool.status === "error" ? "失败" : tool.status === "completed" ? "完成" : "运行中";
      const args = tool.argsSummary ? ` \`${tool.argsSummary.slice(0, 120)}\`` : "";
      return `- \`${tool.toolName}\` (${status})${args}`;
    });
    blocks.push(`**工具调用**\n${toolLines.join("\n")}`);
  }

  if (msg.text.trim()) {
    blocks.push(msg.text.trim());
  }

  return blocks.join("\n\n");
}

/**
 * Serializes conversation history up to (and optionally excluding) `upToMessageId`.
 * Automatically trims optional thinking and tool call summaries when over budget.
 */
export function buildContextMarkdown(
  messages: readonly ChatMessage[],
  upToMessageId?: string,
  options: ContextMarkdownOptions = {},
): ContextMarkdownResult {
  const includeThinking = options.includeThinking ?? false;
  const includeToolCalls = options.includeToolCalls ?? true;
  const maxTokens = options.maxTokens ?? DEFAULT_CONTEXT_TOKEN_BUDGET;

  let slice = messages;
  if (upToMessageId) {
    const idx = messages.findIndex(
      (m) => m.id === upToMessageId || m.leafEntryId === upToMessageId,
    );
    if (idx !== -1) {
      slice = messages.slice(0, idx + 1);
    }
  }

  const trimmed: string[] = [];
  let useThinking = includeThinking;
  let useToolCalls = includeToolCalls;

  const render = () =>
    slice
      .map((msg) =>
        renderMessageSection(msg, { includeThinking: useThinking, includeToolCalls: useToolCalls }),
      )
      .filter(Boolean)
      .join("\n\n---\n\n");

  let markdown = render();
  let estimatedTokens = estimateTokens(markdown);

  if (estimatedTokens > maxTokens && useThinking) {
    useThinking = false;
    trimmed.push("思考过程");
    markdown = render();
    estimatedTokens = estimateTokens(markdown);
  }
  if (estimatedTokens > maxTokens && useToolCalls) {
    useToolCalls = false;
    trimmed.push("工具调用详情");
    markdown = render();
    estimatedTokens = estimateTokens(markdown);
  }

  return {
    markdown,
    estimatedTokens,
    trimmed,
    overBudget: estimatedTokens > maxTokens,
  };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
