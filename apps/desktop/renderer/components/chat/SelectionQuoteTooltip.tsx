import { Quote, Send, X } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { MAX_QUOTE_CHARS } from "@/lib/message-quotes";
import type { MessageQuote } from "@/lib/orpc";

interface SelectionState {
  messageId: string;
  role: "user" | "assistant";
  text: string;
  top: number;
  left: number;
  crossMessage?: boolean;
  tooLong?: boolean;
}

function findMessageEl(node: Node | null): HTMLElement | null {
  let curr: Node | null = node;
  while (curr) {
    if (curr instanceof HTMLElement && curr.dataset.uiMessageId) return curr;
    curr = curr.parentNode;
  }
  return null;
}

function isInsideInteractiveElement(node: Node | null): boolean {
  let curr: Node | null = node;
  while (curr) {
    if (curr instanceof HTMLElement) {
      const tag = curr.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        tag === "A" ||
        curr.getAttribute("role") === "button" ||
        curr.isContentEditable
      ) {
        return true;
      }
    }
    curr = curr.parentNode;
  }
  return false;
}

/**
 * Floating tooltip over selected transcript text allowing users to quote a passage
 * into the composer or send an immediate follow-up question about it.
 */
export function SelectionQuoteTooltip({
  containerRef,
  onAddQuote,
  onSendWithQuote,
}: {
  containerRef: RefObject<HTMLElement | null>;
  onAddQuote: (quote: MessageQuote) => void;
  onSendWithQuote: (quote: MessageQuote, question: string) => void;
}) {
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const replyInputRef = useRef<HTMLInputElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (replyOpen) replyInputRef.current?.focus();
  }, [replyOpen]);

  useEffect(() => {
    const readSelection = () => {
      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (!replyOpen) setSelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      if (
        !container.contains(range.commonAncestorContainer) ||
        isInsideInteractiveElement(range.commonAncestorContainer) ||
        isInsideInteractiveElement(range.startContainer) ||
        isInsideInteractiveElement(range.endContainer)
      ) {
        if (!replyOpen) setSelection(null);
        return;
      }

      const startEl = findMessageEl(range.startContainer);
      const endEl = findMessageEl(range.endContainer);
      if (!startEl || !endEl) {
        if (!replyOpen) setSelection(null);
        return;
      }

      const rawText = sel.toString().trim();
      if (!rawText) {
        if (!replyOpen) setSelection(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      const top = Math.max(52, rect.top - 40);
      const left = Math.min(Math.max(16, rect.left + rect.width / 2), window.innerWidth - 16);

      if (startEl.dataset.uiMessageId !== endEl.dataset.uiMessageId) {
        setSelection({
          messageId: startEl.dataset.uiMessageId ?? "",
          role: startEl.dataset.uiRole === "user" ? "user" : "assistant",
          text: "",
          top,
          left,
          crossMessage: true,
        });
        return;
      }

      if (rawText.length > MAX_QUOTE_CHARS) {
        setSelection({
          messageId: startEl.dataset.uiMessageId ?? "",
          role: startEl.dataset.uiRole === "user" ? "user" : "assistant",
          text: "",
          top,
          left,
          tooLong: true,
        });
        return;
      }

      setSelection({
        messageId: startEl.dataset.uiMessageId ?? "",
        role: startEl.dataset.uiRole === "user" ? "user" : "assistant",
        text: rawText,
        top,
        left,
      });
    };

    const onMouseUp = () => requestAnimationFrame(readSelection);
    const onKeyUp = () => requestAnimationFrame(readSelection);
    const onPointerDown = (e: PointerEvent) => {
      if (tooltipRef.current && e.target instanceof Node && tooltipRef.current.contains(e.target)) {
        return;
      }
      setReplyOpen(false);
      setReplyText("");
      setSelection(null);
    };
    const onScroll = () => {
      if (!replyOpen) setSelection(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (selection || replyOpen)) {
        setReplyOpen(false);
        setReplyText("");
        setSelection(null);
      }
    };

    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [containerRef, replyOpen, selection]);

  if (!selection) return null;

  const makeQuote = (): MessageQuote => ({
    id: crypto.randomUUID(),
    sourceMessageId: selection.messageId,
    role: selection.role,
    text: selection.text,
    createdAt: new Date().toISOString(),
  });

  const dismiss = () => {
    setReplyOpen(false);
    setReplyText("");
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };

  const handleAddToComposer = () => {
    onAddQuote(makeQuote());
    dismiss();
  };

  const handleQuickSend = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onSendWithQuote(makeQuote(), trimmed);
    dismiss();
  };

  return (
    <div
      ref={tooltipRef}
      style={{ top: `${selection.top}px`, left: `${selection.left}px` }}
      className="coco-glass-popover fixed z-50 -translate-x-1/2 rounded-xl px-2 py-1.5 text-footnote shadow-lg"
    >
      {selection.crossMessage ? (
        <div className="flex items-center gap-2 px-1 text-muted-foreground">
          <span>请分段引用（每次选择一段连续正文）</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={dismiss}
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : selection.tooLong ? (
        <div className="flex items-center gap-2 px-1 text-muted-foreground">
          <span>引用内容超过 {MAX_QUOTE_CHARS.toLocaleString("zh-CN")} 字符上限</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={dismiss}
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : replyOpen ? (
        <form onSubmit={handleQuickSend} className="flex w-72 flex-col gap-1.5 p-1">
          <div className="line-clamp-2 border-l-2 border-border pl-2 text-caption text-muted-foreground">
            {selection.text}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={replyInputRef}
              type="text"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="针对这段引用提问…"
              aria-label="关于引用的问题"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background/80 px-2 text-footnote outline-none focus:ring-2 focus:ring-ring"
            />
            <button
              type="submit"
              disabled={!replyText.trim()}
              aria-label="发送引用提问"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-45 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={dismiss}
              aria-label="取消引用"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleAddToComposer}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted cursor-pointer"
          >
            <Quote className="h-3.5 w-3.5" aria-hidden="true" />
            加入输入框
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setReplyOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
          >
            提问…
          </button>
        </div>
      )}
    </div>
  );
}
