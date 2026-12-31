import { ChevronDown, ChevronRight, Play, Undo2 } from "lucide-react";
import { useState } from "react";
import type { QueuedMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";

export function QueueBar({
  items,
  isRunning,
  onDispatch,
  onWithdraw,
}: {
  items: QueuedMessage[];
  isRunning: boolean;
  onDispatch: (itemId: string, mode: "auto" | "interrupt") => Promise<boolean>;
  onWithdraw: (item: QueuedMessage) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(true);

  if (items.length === 0) return null;

  const pausedCount = items.filter((m) => m.paused).length;

  return (
    <div className="coco-surface-card mb-2 overflow-hidden rounded-2xl text-footnote">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          队列 {items.length}
          {pausedCount > 0 && (
            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-caption font-medium text-amber-600 dark:text-amber-300">
              已暂停 {pausedCount}
            </span>
          )}
        </span>
      </button>
      {expanded && (
        <div className="border-t border-border/60">
          {items.map((item, idx) => (
            <div key={item.id}>
              {idx > 0 && <div className="mx-3 border-t border-border/50" />}
              <div className="flex items-center gap-2 px-3 py-2">
                <span
                  className={cn(
                    "shrink-0 rounded-full px-1.5 py-0.5 text-caption font-medium",
                    item.paused
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                      : item.mode === "steer"
                        ? "bg-muted text-foreground"
                        : "bg-muted/70 text-muted-foreground",
                  )}
                >
                  {item.paused ? "已暂停" : item.mode === "steer" ? "纠偏" : "排队"}
                </span>
                <span data-text-selectable className="min-w-0 flex-1 truncate text-foreground/90">
                  {item.text}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {(item.paused || !isRunning) && (
                    <button
                      type="button"
                      title={isRunning ? "打断当前轮并发送" : "发送"}
                      aria-label={isRunning ? "打断当前轮并发送" : "发送排队消息"}
                      onClick={() => void onDispatch(item.id, isRunning ? "interrupt" : "auto")}
                      className={cn(
                        "inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-muted cursor-pointer",
                        isRunning
                          ? "text-amber-600 hover:text-amber-700 dark:text-amber-300"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Play className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="撤回至输入框"
                    aria-label="撤回至输入框"
                    onClick={() => void onWithdraw(item)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Undo2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
