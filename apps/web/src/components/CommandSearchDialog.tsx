import {
  Archive,
  Clock,
  CornerDownLeft,
  Database,
  type LucideIcon,
  MessageSquare,
  Pin,
  Search,
  Settings,
  ShieldCheck,
  SquarePen,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { SessionSummary } from "@/lib/orpc";
import { formatRelativeTime } from "@/lib/presentation";
import { cn } from "@/lib/utils";
import type { SettingsTabId } from "@/settings/SettingsDialog";
import type { WorkspaceView } from "@/sidebar/types";

interface CommandItem {
  id: string;
  group: "actions" | "sessions";
  label: string;
  meta?: string;
  icon: LucideIcon;
  onSelect: () => void;
}

/** Floating Command-K search & quick jump palette matching Lody's frosted sheet aesthetic. */
export function CommandSearchDialog({
  open,
  onOpenChange,
  sessions,
  activeSessionId,
  onSelectSession,
  onCreateSession,
  onSelectView,
  onOpenSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: SessionSummary[];
  activeSessionId: string;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: () => void;
  onSelectView: (view: WorkspaceView) => void;
  onOpenSettings: (tab?: SettingsTabId) => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: CommandItem[] = [
      {
        id: "action:new_chat",
        group: "actions",
        label: "新对话",
        icon: SquarePen,
        onSelect: () => {
          onSelectView("chat");
          onCreateSession();
        },
      },
      {
        id: "action:schedules",
        group: "actions",
        label: "定时任务",
        icon: Clock,
        onSelect: () => onSelectView("schedules"),
      },
      {
        id: "action:datasets",
        group: "actions",
        label: "数据集",
        icon: Database,
        onSelect: () => onSelectView("datasets"),
      },
      {
        id: "action:governance",
        group: "actions",
        label: "治理",
        icon: ShieldCheck,
        onSelect: () => onOpenSettings("governance"),
      },
      {
        id: "action:settings",
        group: "actions",
        label: "设置",
        icon: Settings,
        onSelect: () => onOpenSettings("preferences"),
      },
    ];

    const filteredActions = q ? actions.filter((a) => a.label.toLowerCase().includes(q)) : actions;
    const filteredSessions = sessions
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .map<CommandItem>((s) => ({
        id: `session:${s.sessionId}`,
        group: "sessions",
        label: s.title || "新对话",
        meta: formatRelativeTime(s.updatedAt),
        icon: s.pinned ? Pin : s.archived ? Archive : MessageSquare,
        onSelect: () => {
          onSelectView("chat");
          onSelectSession(s.sessionId);
        },
      }));

    return [...filteredActions, ...filteredSessions];
  }, [query, sessions, onCreateSession, onOpenSettings, onSelectSession, onSelectView]);

  useEffect(() => {
    if (selectedIndex >= items.length) {
      setSelectedIndex(Math.max(0, items.length - 1));
    }
  }, [items.length, selectedIndex]);

  const scrollActiveIntoView = () => {
    requestAnimationFrame(() => {
      const activeEl = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
      activeEl?.scrollIntoView({ block: "nearest" });
    });
  };

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    onOpenChange(false);
    item.onSelect();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) {
        setSelectedIndex((i) => (i + 1) % items.length);
        scrollActiveIntoView();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) {
        setSelectedIndex((i) => (i - 1 + items.length) % items.length);
        scrollActiveIntoView();
      }
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      runItem(items[selectedIndex]);
    }
  };

  const sessionStartIndex = items.findIndex((item) => item.group === "sessions");
  const hasActions = items.some((item) => item.group === "actions");
  const hasSessions = sessionStartIndex !== -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[18%] -translate-y-0 gap-0 overflow-hidden rounded-xl p-0 sm:max-w-[540px]"
      >
        <DialogTitle className="sr-only">搜索</DialogTitle>
        <div className="flex h-11 items-center gap-2.5 border-b border-border/70 px-3.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="搜索对话或跳转..."
            aria-label="搜索对话或跳转"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          <kbd className="hidden rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[340px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-muted-foreground">无匹配结果</div>
          ) : (
            <>
              {hasActions && (
                <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">
                  操作
                </div>
              )}
              {items.map((item, idx) => {
                const Icon = item.icon;
                const selected = idx === selectedIndex;
                const isCurrent = item.id === `session:${activeSessionId}`;
                const showSessionsHeader = hasSessions && idx === sessionStartIndex;
                return (
                  <div key={item.id}>
                    {showSessionsHeader && (
                      <div
                        className={cn(
                          "px-2.5 pb-1 text-[11px] font-medium text-muted-foreground",
                          hasActions ? "pt-3" : "pt-1.5",
                        )}
                      >
                        对话
                      </div>
                    )}
                    <button
                      type="button"
                      data-selected={selected}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => runItem(item)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors cursor-pointer",
                        selected
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground/85 hover:bg-muted/70",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          selected ? "text-foreground" : "text-muted-foreground",
                        )}
                      />
                      <span className={cn("min-w-0 flex-1 truncate", isCurrent && "font-medium")}>
                        {item.label}
                      </span>
                      {item.meta && (
                        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {item.meta}
                        </span>
                      )}
                      {selected && (
                        <CornerDownLeft className="h-3 w-3 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
