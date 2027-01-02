import { Popover } from "@base-ui/react/popover";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  Info,
  MoreHorizontal,
  Pencil,
  Play,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { QueuedMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";

function formatQueuedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function QueueBar({
  items,
  isRunning,
  editingItemId,
  onDispatch,
  onWithdraw,
  onReorder,
  onStartEdit,
  onRemove,
}: {
  items: QueuedMessage[];
  isRunning: boolean;
  editingItemId?: string | null;
  onDispatch: (itemId: string, mode: "auto" | "interrupt") => Promise<boolean>;
  onWithdraw: (item: QueuedMessage) => Promise<void>;
  onReorder?: (itemId: string, targetIndex: number) => Promise<boolean>;
  onStartEdit?: (item: QueuedMessage) => void;
  onRemove?: (itemId: string) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<{ item: QueuedMessage; index: number } | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  if (items.length === 0) return null;

  const pausedCount = items.filter((m) => m.paused).length;

  const handleConfirmDelete = async () => {
    if (!pendingDelete || !onRemove) return;
    setDeleting(true);
    try {
      await onRemove(pendingDelete.item.id);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  return (
    <>
      <div className="coco-surface-card mb-2 overflow-hidden rounded-2xl text-footnote">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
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
            {items.map((item, idx) => {
              const isEditing = editingItemId === item.id;
              return (
                <div key={item.id}>
                  {idx > 0 && <div className="mx-3 border-t border-border/50" />}
                  <div
                    className={cn("flex items-center gap-2 px-3 py-2", isEditing && "bg-muted/50")}
                  >
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-0.5 text-caption font-medium",
                        isEditing
                          ? "bg-foreground/15 text-foreground"
                          : item.paused
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                            : item.mode === "steer"
                              ? "bg-muted text-foreground"
                              : "bg-muted/70 text-muted-foreground",
                      )}
                    >
                      {isEditing
                        ? "编辑中"
                        : item.paused
                          ? "已暂停"
                          : item.mode === "steer"
                            ? "纠偏"
                            : "排队"}
                    </span>
                    <span
                      data-text-selectable
                      className="min-w-0 flex-1 truncate text-foreground/90"
                    >
                      {item.text}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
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
                          <Play className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                      {onStartEdit && (
                        <button
                          type="button"
                          title="编辑排队消息"
                          aria-label="编辑排队消息"
                          onClick={() => onStartEdit(item)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="撤回至输入框"
                        aria-label="撤回至输入框"
                        onClick={() => void onWithdraw(item)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                      >
                        <Undo2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                      {(onReorder || onRemove) && (
                        <Popover.Root>
                          <Popover.Trigger
                            type="button"
                            aria-label="更多队列操作"
                            title="更多操作"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          </Popover.Trigger>
                          <Popover.Portal>
                            <Popover.Positioner
                              side="top"
                              align="end"
                              sideOffset={6}
                              className="z-50"
                            >
                              <Popover.Popup className="coco-glass-popover w-48 rounded-xl p-1 text-footnote shadow-lg">
                                {onReorder && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => void onReorder(item.id, 0)}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer"
                                    >
                                      <ArrowUpToLine className="h-3.5 w-3.5" aria-hidden="true" />
                                      置顶（移到队首）
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => void onReorder(item.id, idx - 1)}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer"
                                    >
                                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                      上移
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === items.length - 1}
                                      onClick={() => void onReorder(item.id, idx + 1)}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer"
                                    >
                                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                      下移
                                    </button>
                                  </>
                                )}
                                <Popover.Root>
                                  <Popover.Trigger
                                    type="button"
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted cursor-pointer"
                                  >
                                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                                    消息详情
                                  </Popover.Trigger>
                                  <Popover.Portal>
                                    <Popover.Positioner
                                      side="left"
                                      align="start"
                                      sideOffset={8}
                                      className="z-50"
                                    >
                                      <Popover.Popup className="coco-glass-popover w-56 rounded-xl p-3 text-caption shadow-lg tabular-nums">
                                        <Popover.Title className="font-medium text-foreground">
                                          消息详情
                                        </Popover.Title>
                                        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground [&_dd]:truncate [&_dd]:text-right [&_dd]:text-foreground">
                                          <dt>模式</dt>
                                          <dd>{item.mode === "steer" ? "纠偏" : "排队"}</dd>
                                          <dt>排队时间</dt>
                                          <dd>{formatQueuedTime(item.createdAt)}</dd>
                                          {item.updatedAt && (
                                            <>
                                              <dt>编辑时间</dt>
                                              <dd>{formatQueuedTime(item.updatedAt)}</dd>
                                            </>
                                          )}
                                          {item.model && (
                                            <>
                                              <dt>模型</dt>
                                              <dd>{item.model.modelId}</dd>
                                            </>
                                          )}
                                          {item.quotes?.length ? (
                                            <>
                                              <dt>引用</dt>
                                              <dd>{item.quotes.length} 处</dd>
                                            </>
                                          ) : null}
                                          {item.attachmentNames?.length ? (
                                            <>
                                              <dt>附件</dt>
                                              <dd>{item.attachmentNames.length} 个</dd>
                                            </>
                                          ) : null}
                                        </dl>
                                      </Popover.Popup>
                                    </Popover.Positioner>
                                  </Popover.Portal>
                                </Popover.Root>
                                {onRemove && (
                                  <>
                                    <div className="my-1 border-t border-border/60" />
                                    <button
                                      type="button"
                                      onClick={() => setPendingDelete({ item, index: idx + 1 })}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      删除此消息
                                    </button>
                                  </>
                                )}
                              </Popover.Popup>
                            </Popover.Positioner>
                          </Popover.Portal>
                        </Popover.Root>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `删除第 ${pendingDelete.index} 条排队消息？` : ""}
        description="这条消息和未保存的修改将一并删除，无法撤销。"
        confirmLabel="删除消息"
        cancelLabel="保留消息"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}
