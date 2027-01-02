import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

const COLLAPSE_LINE_THRESHOLD = 12;
const COLLAPSE_CHAR_THRESHOLD = 1_200;

export function shouldCollapseUserText(text: string): boolean {
  if (!text) return false;
  if (text.length > COLLAPSE_CHAR_THRESHOLD) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines += 1;
      if (lines > COLLAPSE_LINE_THRESHOLD) return true;
    }
  }
  return false;
}

export function countTextLines(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

/**
 * Collapses long pasted user messages by default while keeping the full raw text
 * intact for copying, quoting, and forking.
 */
export function CollapsibleUserText({ text }: { text: string }) {
  const collapsible = shouldCollapseUserText(text);
  const [expanded, setExpanded] = useState(false);

  if (!collapsible) {
    return <div className="whitespace-pre-wrap break-words">{text}</div>;
  }

  const lineCount = countTextLines(text);
  const preview = text.split("\n").slice(0, 8).join("\n").slice(0, 600);

  return (
    <div>
      <div className="whitespace-pre-wrap break-words">
        {expanded ? text : `${preview}${preview.length < text.length ? "…" : ""}`}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="mt-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption font-medium text-muted-foreground transition-colors hover:bg-background/50 hover:text-foreground cursor-pointer"
      >
        {expanded ? (
          <>
            <ChevronUp className="h-3 w-3" aria-hidden="true" />
            收起粘贴文本
          </>
        ) : (
          <>
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
            展开全部（{lineCount} 行 · {text.length.toLocaleString("zh-CN")} 字）
          </>
        )}
      </button>
    </div>
  );
}
