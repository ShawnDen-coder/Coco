import { Popover } from "@base-ui/react/popover";
import {
  Check,
  Copy,
  FileText,
  GitFork,
  Image as ImageIcon,
  Pencil,
  Pin,
  PinOff,
  Quote,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TurnMetaPopover } from "@/components/chat/TurnMetaPopover";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import {
  buildContextMarkdown,
  copyTextToClipboard,
  formatSingleMessageText,
} from "@/lib/message-export";
import type { ChatMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";

/**
 * Quiet per-message action strip shown on hover, keyboard focus, or touch screens.
 * Keeps copy, context export, pin, quote, fork, share image, and turn metadata together.
 */
export function MessageActions({
  msg,
  messages,
  isPinned,
  isRunning,
  onTogglePin,
  onQuoteMessage,
  onFork,
  onOpenShareImage,
}: {
  msg: ChatMessage;
  messages: readonly ChatMessage[];
  isPinned: boolean;
  isRunning: boolean;
  onTogglePin: (messageId: string, pin: boolean) => void;
  onQuoteMessage?: (msg: ChatMessage) => void;
  onFork?: (
    messageId: string,
    mode: "branch" | "text",
    options?: { beforeMessage?: boolean; prefillUserText?: string },
  ) => void;
  onOpenShareImage?: (messageId: string) => void;
}) {
  const [copiedKind, setCopiedKind] = useState<"message" | "context" | null>(null);
  const [forkOpen, setForkOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const flashCopied = (kind: "message" | "context") => {
    setCopiedKind(kind);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopiedKind(null), COPY_FEEDBACK_MS);
  };

  const handleCopyMessage = () => {
    const text = formatSingleMessageText(msg);
    void copyTextToClipboard(text).then((ok) => {
      if (ok) flashCopied("message");
    });
  };

  const handleCopyContext = () => {
    const res = buildContextMarkdown(messages, msg.id, { includeToolCalls: true });
    void copyTextToClipboard(res.markdown).then((ok) => {
      if (ok) flashCopied("context");
    });
  };

  const isUser = msg.role === "user";
  const pinTargetId = msg.id;
  const btnCls =
    "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div
      data-ui-kind="message-actions"
      className={cn(
        "mt-1 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 [@media(hover:none)]:opacity-100",
        (isPinned || forkOpen || copiedKind !== null) && "opacity-100",
        isUser ? "justify-end" : "justify-start",
      )}
    >
      <button
        type="button"
        onClick={handleCopyMessage}
        aria-label={copiedKind === "message" ? "已复制消息" : "复制消息"}
        title={copiedKind === "message" ? "已复制" : isUser ? "复制消息" : "复制回答"}
        className={btnCls}
      >
        {copiedKind === "message" ? (
          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      <button
        type="button"
        onClick={handleCopyContext}
        aria-label={copiedKind === "context" ? "已复制上下文 Markdown" : "复制上下文为 Markdown"}
        title={copiedKind === "context" ? "已复制" : "复制截至此条的 Markdown"}
        className={btnCls}
      >
        {copiedKind === "context" ? (
          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        ) : (
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onTogglePin(pinTargetId, !isPinned)}
        aria-label={isPinned ? "取消置顶此消息" : "置顶此消息"}
        title={isPinned ? "取消置顶" : "置顶此消息"}
        className={cn(btnCls, isPinned && "text-foreground")}
      >
        {isPinned ? (
          <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Pin className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      {onQuoteMessage && msg.text.trim() && (
        <button
          type="button"
          onClick={() => onQuoteMessage(msg)}
          aria-label="引用此消息"
          title="引用此消息"
          className={btnCls}
        >
          <Quote className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      {onFork && (
        <Popover.Root open={forkOpen} onOpenChange={setForkOpen}>
          <Popover.Trigger
            type="button"
            disabled={isRunning}
            aria-label={isUser ? "编辑或分叉消息" : "分叉对话"}
            title={isRunning ? "等待当前回复完成后可分叉" : isUser ? "编辑或分叉" : "分叉对话"}
            className={btnCls}
          >
            {isUser ? (
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner
              side="top"
              align={isUser ? "end" : "start"}
              sideOffset={6}
              className="z-50"
            >
              <Popover.Popup className="coco-glass-popover w-60 rounded-xl p-1 text-footnote shadow-lg">
                {isUser && (
                  <button
                    type="button"
                    onClick={() => {
                      setForkOpen(false);
                      onFork(msg.id, "branch", {
                        beforeMessage: true,
                        prefillUserText: msg.text,
                      });
                    }}
                    className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted cursor-pointer"
                  >
                    <span className="font-medium text-foreground">在新会话中编辑</span>
                    <span className="text-caption text-muted-foreground">
                      从上一条回复继续，原对话保持不变
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setForkOpen(false);
                    onFork(msg.id, "branch");
                  }}
                  className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted cursor-pointer"
                >
                  <span className="font-medium text-foreground">分叉到新会话</span>
                  <span className="text-caption text-muted-foreground">
                    保留截至此条的完整历史，独立续聊
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForkOpen(false);
                    onFork(msg.id, "text");
                  }}
                  className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted cursor-pointer"
                >
                  <span className="font-medium text-foreground">以文本形式分叉</span>
                  <span className="text-caption text-muted-foreground">
                    把历史作为文本填入草稿，可切换模型
                  </span>
                </button>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}

      {onOpenShareImage && (
        <button
          type="button"
          onClick={() => onOpenShareImage(msg.id)}
          aria-label="分享为图片"
          title="分享为图片…"
          className={btnCls}
        >
          <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      {!isUser && msg.turnMeta && <TurnMetaPopover turnMeta={msg.turnMeta} />}
    </div>
  );
}
