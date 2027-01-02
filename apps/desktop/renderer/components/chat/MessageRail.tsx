import { type RefObject, useEffect, useMemo, useState } from "react";
import type { ChatMessage } from "@/lib/orpc";
import { formatMessageTimestamp } from "@/lib/presentation";
import { cn } from "@/lib/utils";

const MAX_RAIL_TICKS = 48;

export interface RailItem {
  id: string;
  role: ChatMessage["role"];
  snippet: string;
  timestamp: string;
  widthClass: string;
}

function getTickWidthClass(msg: ChatMessage): string {
  const len = msg.text.trim().length;
  if (msg.role === "user") return len > 120 ? "w-3.5" : "w-2.5";
  if (len > 480) return "w-4";
  if (len > 160) return "w-3";
  return "w-2";
}

function summarizeSnippet(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "(空消息)";
  return compact.length > 44 ? `${compact.slice(0, 44)}…` : compact;
}

/**
 * Downsamples long transcripts evenly while preserving the first and last messages
 * so the left-edge locator rail always fits comfortably inside the viewport.
 */
export function buildMessageRailItems(messages: readonly ChatMessage[]): RailItem[] {
  if (messages.length < 2) return [];
  let source: readonly ChatMessage[] = messages;
  if (messages.length > MAX_RAIL_TICKS) {
    const picked: ChatMessage[] = [];
    const lastIdx = messages.length - 1;
    for (let i = 0; i < MAX_RAIL_TICKS; i += 1) {
      const idx = Math.round((i / (MAX_RAIL_TICKS - 1)) * lastIdx);
      const item = messages[idx];
      if (item && picked[picked.length - 1]?.id !== item.id) {
        picked.push(item);
      }
    }
    source = picked;
  }

  return source.map((msg) => ({
    id: msg.id,
    role: msg.role,
    snippet: summarizeSnippet(msg.text),
    timestamp: msg.role === "user" ? msg.timestamp : (msg.turnMeta?.endedAt ?? msg.timestamp),
    widthClass: getTickWidthClass(msg),
  }));
}

function findActiveMessageId(container: HTMLElement, itemIds: readonly string[]): string | null {
  if (itemIds.length === 0) return null;
  const containerRect = container.getBoundingClientRect();
  const anchorY = containerRect.top + containerRect.height * 0.32;
  const allowed = new Set(itemIds);
  const nodes = container.querySelectorAll<HTMLElement>("[data-ui-message-id]");
  let bestId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const node of nodes) {
    const id = node.getAttribute("data-ui-message-id");
    if (!id || !allowed.has(id)) continue;
    const rect = node.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) continue;
    if (rect.top <= anchorY && rect.bottom >= anchorY) {
      return id;
    }
    const distance = Math.min(Math.abs(rect.top - anchorY), Math.abs(rect.bottom - anchorY));
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = id;
    }
  }

  return bestId ?? itemIds[itemIds.length - 1] ?? null;
}

/**
 * Quiet left-edge message locator rail (Lody-style minimap ticks).
 * Reflects message density, highlights the message nearest the reading anchor,
 * previews on hover/focus, and jumps smoothly on click.
 */
export function MessageRail({
  messages,
  scrollContainerRef,
  topOffsetPx = 56,
  bottomOffsetPx = 120,
  onScrollToMessage,
}: {
  messages: readonly ChatMessage[];
  scrollContainerRef: RefObject<HTMLElement | null>;
  topOffsetPx?: number;
  bottomOffsetPx?: number;
  onScrollToMessage: (messageId: string) => void;
}) {
  const items = useMemo(() => buildMessageRailItems(messages), [messages]);
  const [activeId, setActiveId] = useState<string | null>(
    () => items[items.length - 1]?.id ?? null,
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || items.length === 0) return;

    const itemIds = items.map((item) => item.id);
    let rafId: number | null = null;
    const update = () => {
      rafId = null;
      const next = findActiveMessageId(container, itemIds);
      if (next) setActiveId(next);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(update);
    };

    update();
    container.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    ro?.observe(container);

    return () => {
      container.removeEventListener("scroll", schedule);
      ro?.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef, items]);

  if (items.length < 2) return null;

  return (
    <nav
      aria-label="对话消息导航"
      style={{ top: `${topOffsetPx}px`, bottom: `${bottomOffsetPx}px` }}
      className="pointer-events-none absolute left-2 z-10 hidden flex-col items-start justify-center sm:flex"
    >
      <div className="pointer-events-auto flex max-h-full flex-col items-start gap-0.5 py-1">
        {items.map((item) => {
          const isActive = item.id === activeId;
          const isHovered = item.id === hoveredId;
          const roleLabel = item.role === "user" ? "我" : "Coco";
          const clock = formatMessageTimestamp(item.timestamp);

          return (
            <div key={item.id} className="relative flex items-center">
              <button
                type="button"
                aria-label={`跳转到${roleLabel}消息：${item.snippet}`}
                aria-current={isActive ? "location" : undefined}
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId((curr) => (curr === item.id ? null : curr))}
                onFocus={() => setHoveredId(item.id)}
                onBlur={() => setHoveredId((curr) => (curr === item.id ? null : curr))}
                onClick={() => onScrollToMessage(item.id)}
                className="group flex h-2.5 w-6 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
              >
                <span
                  className={cn(
                    "block h-[2px] rounded-full transition-all duration-150",
                    isActive
                      ? "w-5 bg-foreground"
                      : cn(
                          item.widthClass,
                          "bg-muted-foreground/30 group-hover:w-4 group-hover:bg-foreground/75",
                        ),
                  )}
                />
              </button>

              {isHovered && (
                <div
                  role="tooltip"
                  className="coco-glass-popover pointer-events-none absolute left-7 z-30 w-56 rounded-lg px-2.5 py-1.5 text-caption text-foreground shadow-md"
                >
                  <div className="mb-0.5 flex items-center justify-between gap-2 text-muted-foreground tabular-nums">
                    <span>{roleLabel}</span>
                    {clock && <span>{clock}</span>}
                  </div>
                  <div className="line-clamp-2 break-words text-footnote text-foreground/90">
                    {item.snippet}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
