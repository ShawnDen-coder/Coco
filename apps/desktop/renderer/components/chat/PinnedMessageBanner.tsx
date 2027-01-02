import { Pin, X } from "lucide-react";
import { memo, useMemo } from "react";
import type { ChatMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";

/**
 * Single-line banner anchored beneath ChatHeader when the session has a pinned message.
 * Clicking scrolls to the original message; closing clears the pin across restarts.
 */
export const PinnedMessageBanner = memo(function PinnedMessageBanner({
  pinnedHistoryId,
  messages,
  fullWidth,
  onScrollToMessage,
  onUnpin,
}: {
  pinnedHistoryId: string | null;
  messages: readonly ChatMessage[];
  fullWidth: boolean;
  onScrollToMessage: (messageId: string) => void;
  onUnpin: () => void;
}) {
  const pinnedMessage = useMemo(() => {
    if (!pinnedHistoryId) return null;
    return (
      messages.find((m) => m.id === pinnedHistoryId || m.leafEntryId === pinnedHistoryId) ?? null
    );
  }, [pinnedHistoryId, messages]);

  const previewText = useMemo(() => {
    if (!pinnedMessage) return "";
    return pinnedMessage.text.replace(/\s+/g, " ").trim();
  }, [pinnedMessage]);

  if (!pinnedMessage || !previewText) return null;

  const speaker = pinnedMessage.role === "user" ? "用户" : "Coco";

  return (
    <div
      data-ui-kind="pinned-message-banner"
      className="coco-glass-bar absolute inset-x-0 top-10 z-10 border-b border-border/60 bg-background/85 px-4 py-1.5 backdrop-blur-md sm:px-8"
    >
      <div
        className={cn(
          "mx-auto flex items-center gap-2",
          fullWidth ? "coco-measure-wide" : "coco-measure",
        )}
      >
        <Pin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <button
          type="button"
          onClick={() => onScrollToMessage(pinnedMessage.id)}
          title={`${speaker}：${pinnedMessage.text}`}
          className="min-w-0 flex-1 truncate rounded-md px-1 py-0.5 text-left text-footnote text-foreground/90 transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
        >
          <span className="mr-1.5 font-medium text-muted-foreground">{speaker}</span>
          {previewText}
        </button>
        <button
          type="button"
          onClick={onUnpin}
          aria-label="取消置顶消息"
          title="取消置顶"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
