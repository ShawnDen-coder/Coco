import {
  Archive,
  ArchiveRestore,
  Check,
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { SessionSummary } from "@/lib/orpc";
import { cn } from "@/lib/utils";

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "0m";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return `${diffWeek}w`;
  return new Date(ts).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function SessionRow({
  session,
  active,
  onSelect,
  onRename,
  onArchive,
  onPin,
  onDelete,
}: {
  session: SessionSummary;
  active: boolean;
  onSelect: () => void;
  onRename: (title: string) => Promise<void>;
  onArchive: (archived: boolean) => Promise<void>;
  onPin: (pinned: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(session.title);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  useEffect(() => {
    if (editing) {
      setDraftTitle(session.title);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing, session.title]);

  const commitRename = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = draftTitle.trim();
    setEditing(false);
    if (!trimmed || trimmed === session.title) return;
    await onRename(trimmed);
  };

  if (editing) {
    return (
      <form
        onSubmit={(e) => void commitRename(e)}
        className="flex items-center gap-1 rounded-lg bg-sidebar-active px-2 py-1.5"
      >
        <input
          ref={inputRef}
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
          className="min-w-0 flex-1 rounded bg-background px-1.5 py-0.5 text-[13px] text-foreground outline-none ring-1 ring-border focus:ring-ring"
        />
        <button
          type="submit"
          title="保存"
          className="rounded p-1 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="取消"
          onClick={() => setEditing(false)}
          className="rounded p-1 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </form>
    );
  }

  return (
    <div
      className={cn(
        "group relative flex items-center gap-2 rounded-xl px-2.5 py-[7px] text-[13px] transition-all duration-150",
        active
          ? "coco-glass-active-pill text-sidebar-foreground"
          : "text-sidebar-foreground/85 hover:bg-sidebar-hover hover:text-sidebar-foreground",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={() => setEditing(true)}
        className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        title={session.title}
      >
        {session.pinned && (
          <Pin className="h-3 w-3 shrink-0 text-sidebar-muted" aria-hidden="true" />
        )}
        <span className={cn("min-w-0 flex-1 truncate", active && "font-medium")}>
          {session.title}
        </span>
      </button>

      {/* Live status / relative time (fades out on hover when action trigger shows) */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-sidebar-muted",
          menuOpen ? "opacity-0" : "group-hover:opacity-0",
        )}
      >
        {session.status === "waiting_approval" ? (
          <span
            className="inline-flex h-2 w-2 rounded-full bg-amber-400 animate-pulse"
            title="等待审批"
          />
        ) : session.status === "running" ? (
          <Loader2 className="h-3 w-3 animate-spin text-indicator" aria-label="运行中" />
        ) : session.unread && !active ? (
          <span className="inline-flex h-1.5 w-1.5 rounded-full bg-indicator" title="有新回复" />
        ) : null}
        <span>{formatRelativeTime(session.updatedAt)}</span>
      </div>

      {/* Hover action trigger */}
      <div
        ref={menuRef}
        className={cn(
          "absolute right-1.5 flex items-center",
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
        )}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          aria-label="会话操作"
          className="rounded-md p-1 text-sidebar-muted hover:bg-background/70 hover:text-sidebar-foreground cursor-pointer"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>

        {menuOpen && (
          <div className="coco-glass-popover absolute right-0 top-7 z-40 w-36 overflow-hidden rounded-xl p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setEditing(true);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
              重命名
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void onPin(!session.pinned);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted cursor-pointer"
            >
              {session.pinned ? (
                <PinOff className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <Pin className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              {session.pinned ? "取消置顶" : "置顶"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void onArchive(!session.archived);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted cursor-pointer"
            >
              {session.archived ? (
                <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <Archive className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              {session.archived ? "恢复对话" : "归档"}
            </button>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                if (window.confirm(`确定删除对话「${session.title}」吗？此操作无法撤销。`)) {
                  void onDelete();
                }
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-red-500 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
