import {
  CARD_SIZE_META,
  type DashboardCard,
  type DashboardCardKind,
  type DashboardMetricTone,
} from "../contract.js";
import { createDashboardIcons } from "./icons.js";
import type { Host, ReactApi } from "./types.js";

function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

function toneStyle(tone: DashboardMetricTone | undefined): React.CSSProperties {
  switch (tone) {
    case "success":
      return { background: "var(--hig-success-bg)", color: "var(--hig-success-fg)" };
    case "warning":
      return { background: "var(--hig-warn-bg)", color: "var(--hig-warn-fg)" };
    case "danger":
      return { background: "var(--hig-danger-bg)", color: "var(--hig-danger-fg)" };
    case "info":
      return { background: "var(--hig-info-bg)", color: "var(--hig-info-fg)" };
    default:
      return { background: "var(--hig-surface-2)", color: "var(--hig-label-2)" };
  }
}

export function createBentoCardComponent(React: ReactApi, host: Host) {
  const icons = createDashboardIcons(React);

  function kindIcon(kind: DashboardCardKind) {
    if (kind === "metric") return <icons.Activity size={13} />;
    if (kind === "prompt") return <icons.Terminal size={13} />;
    if (kind === "openui") return <icons.Sparkles size={13} />;
    return <icons.FileText size={13} />;
  }

  return function BentoCard({
    card,
    index,
    total,
    mode,
    layoutClass,
    draggingCardId,
    dropTargetId,
    onDragStart,
    onDragOver,
    onDrop,
    onDragEnd,
    onCycleSize,
    onMove,
    onEdit,
    onDelete,
    onRunPrompt,
  }: {
    card: DashboardCard;
    index: number;
    total: number;
    mode: "sidebar" | "canvas";
    layoutClass?: string;
    draggingCardId: string | null;
    dropTargetId: string | null;
    onDragStart: (cardId: string, e: React.DragEvent<HTMLElement>) => void;
    onDragOver: (cardId: string, e: React.DragEvent<HTMLElement>) => void;
    onDrop: (cardId: string, e: React.DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
    onCycleSize: (card: DashboardCard) => void;
    onMove: (index: number, delta: -1 | 1) => void;
    onEdit: (card: DashboardCard) => void;
    onDelete: (card: DashboardCard) => void;
    onRunPrompt?: (prompt: string) => void;
  }) {
    const compact = mode === "sidebar";
    const sizeMeta = CARD_SIZE_META[card.size];
    const spanClass = layoutClass ?? (compact ? sizeMeta.sidebarSpan : sizeMeta.canvasSpan);
    const isDragging = draggingCardId === card.cardId;
    const isDropTarget = dropTargetId === card.cardId && draggingCardId !== card.cardId;
    const btnCls =
      "inline-flex h-6 w-6 items-center justify-center rounded-md transition-opacity hover:opacity-100 opacity-75 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer";

    return (
      <article
        draggable
        onDragStart={(e) => onDragStart(card.cardId, e)}
        onDragOver={(e) => onDragOver(card.cardId, e)}
        onDrop={(e) => onDrop(card.cardId, e)}
        onDragEnd={onDragEnd}
        style={{
          background: "var(--hig-surface, var(--card))",
          borderColor: "var(--hig-hairline, var(--border))",
          boxShadow: "var(--hig-shadow, none)",
          color: "var(--hig-label, var(--foreground))",
        }}
        className={cls(
          "group/bento relative flex min-h-[116px] min-w-0 flex-col border transition-transform duration-150 motion-reduce:transition-none",
          compact ? "rounded-[18px] p-3.5" : "rounded-[22px] p-5",
          spanClass,
          isDragging && "opacity-45 scale-[0.98]",
          isDropTarget && "ring-2 ring-[var(--hig-accent,var(--ring))]",
        )}
      >
        <div
          className={cls("flex items-center justify-between gap-1.5", compact ? "mb-2" : "mb-3")}
        >
          <div
            style={{ color: "var(--hig-label-2, var(--muted-foreground))" }}
            className="flex min-w-0 cursor-grab items-center gap-1.5 active:cursor-grabbing"
          >
            <span className="shrink-0" aria-hidden="true">
              {kindIcon(card.kind)}
            </span>
            <h3
              title={card.title}
              className={cls(
                "min-w-0 truncate font-semibold tracking-tight",
                compact ? "text-footnote" : "text-subheadline",
              )}
            >
              {card.title}
            </h3>
          </div>

          <div
            style={{ color: "var(--hig-label-2, var(--muted-foreground))" }}
            className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/bento:opacity-100 group-focus-within/bento:opacity-100 [@media(hover:none)]:opacity-100"
          >
            {!compact && (
              <>
                <button
                  type="button"
                  aria-label="前移卡片"
                  title="前移"
                  disabled={index === 0}
                  onClick={() => onMove(index, -1)}
                  className={btnCls}
                >
                  <icons.ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  aria-label="后移卡片"
                  title="后移"
                  disabled={index === total - 1}
                  onClick={() => onMove(index, 1)}
                  className={btnCls}
                >
                  <icons.ArrowDown size={12} />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={`切换卡片尺寸，当前 ${sizeMeta.shortLabel}`}
              title={`尺寸 ${sizeMeta.shortLabel}`}
              onClick={() => onCycleSize(card)}
              className={cls(btnCls, "w-auto gap-0.5 px-1.5 font-mono text-caption")}
            >
              <icons.Maximize size={10} />
              <span>{sizeMeta.shortLabel}</span>
            </button>
            <button
              type="button"
              aria-label={`编辑卡片「${card.title}」`}
              title="编辑"
              onClick={() => onEdit(card)}
              className={btnCls}
            >
              <icons.Pencil size={12} />
            </button>
            <button
              type="button"
              aria-label={`删除卡片「${card.title}」`}
              title="删除"
              onClick={() => onDelete(card)}
              className={btnCls}
              style={{ color: "var(--hig-danger-fg, var(--destructive))" }}
            >
              <icons.Trash size={12} />
            </button>
          </div>
        </div>

        {card.kind === "metric" && (
          <div className="flex min-h-0 flex-1 flex-col justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="text-title font-bold leading-none tracking-tight tabular-nums">
                {card.config.value?.trim() || "—"}
              </span>
              {card.config.unit?.trim() && (
                <span
                  style={{ color: "var(--hig-label-2, var(--muted-foreground))" }}
                  className="text-footnote font-medium"
                >
                  {card.config.unit.trim()}
                </span>
              )}
            </div>
            {(card.config.delta?.trim() || card.config.caption?.trim()) && (
              <div className="flex flex-wrap items-center gap-2">
                {card.config.delta?.trim() && (
                  <span
                    style={toneStyle(card.config.tone)}
                    className="rounded-full px-2 py-0.5 text-caption font-semibold tabular-nums"
                  >
                    {card.config.delta.trim()}
                  </span>
                )}
                {card.config.caption?.trim() && (
                  <span
                    style={{ color: "var(--hig-label-2, var(--muted-foreground))" }}
                    className="min-w-0 truncate text-caption"
                  >
                    {card.config.caption.trim()}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {card.kind === "prompt" && (
          <div className="flex min-h-0 flex-1 flex-col justify-between gap-2.5 pt-0.5">
            <div className="space-y-1">
              <p
                style={{ color: "var(--hig-label, var(--foreground))" }}
                className="line-clamp-3 text-footnote leading-relaxed opacity-85"
              >
                {card.config.prompt?.trim() || "点击编辑填入常用指令"}
              </p>
              {card.config.hint?.trim() && (
                <p
                  style={{ color: "var(--hig-label-3, var(--muted-foreground))" }}
                  className="truncate text-caption"
                >
                  {card.config.hint.trim()}
                </p>
              )}
            </div>
            {card.config.prompt?.trim() && onRunPrompt && (
              <button
                type="button"
                onClick={() => onRunPrompt(card.config.prompt?.trim() ?? "")}
                style={{
                  background: "var(--hig-surface-2, var(--muted))",
                  color: "var(--hig-label, var(--foreground))",
                }}
                className="inline-flex h-7 w-fit items-center gap-1.5 rounded-full px-3 text-caption font-medium transition-opacity hover:opacity-85 cursor-pointer"
              >
                <icons.Send size={11} />
                发送到对话
              </button>
            )}
          </div>
        )}

        {card.kind === "note" && (
          <div
            data-text-selectable
            style={{ color: "var(--hig-label, var(--foreground))" }}
            className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words text-footnote leading-relaxed opacity-90"
          >
            {card.config.body?.trim() || "暂无内容，点击编辑添加。"}
          </div>
        )}

        {card.kind === "openui" && (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl">
            {card.config.code?.trim() ? (
              host.renderOpenUI ? (
                (host.renderOpenUI(card.config.code.trim(), {
                  sessionId: card.sourceSessionId ?? "dashboard",
                  messageId: `dash-${card.cardId}`,
                }) as React.ReactElement)
              ) : (
                <pre
                  style={{
                    background: "var(--hig-surface-2, var(--muted))",
                    color: "var(--hig-label-2, var(--muted-foreground))",
                  }}
                  className="overflow-x-auto rounded-xl p-3 font-mono text-caption"
                >
                  {card.config.code.trim()}
                </pre>
              )
            ) : (
              <p
                style={{ color: "var(--hig-label-2, var(--muted-foreground))" }}
                className="text-footnote"
              >
                暂无 OpenUI 代码，点击编辑粘贴。
              </p>
            )}
          </div>
        )}
      </article>
    );
  };
}
