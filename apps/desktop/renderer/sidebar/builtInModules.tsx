import { Archive, Clock, MessageSquare, Pin, Search, SquarePen } from "lucide-react";
import { lazy, useState } from "react";
import { hasStartedSession } from "@/hooks/coco-state";
import { DEFAULT_VISIBLE_SESSIONS_LIMIT } from "@/lib/constants";
import type { SessionSummary } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { registerSidebarNavItem, registerSidebarSection } from "./registry";
import { SessionRow } from "./SessionRow";
import type { SidebarContextValue } from "./types";

const SchedulesPanel = lazy(() =>
  import("@/components/panels/SchedulesPanel").then((m) => ({ default: m.SchedulesPanel })),
);

export function filterSessions(
  sessions: SessionSummary[],
  query: string,
  filter: "all" | "unread" = "all",
): SessionSummary[] {
  let started = sessions.filter(hasStartedSession);
  if (filter === "unread") {
    started = started.filter((s) => s.unread);
  }
  const q = query.trim().toLowerCase();
  if (!q) return started;
  return started.filter((s) => s.title.toLowerCase().includes(q));
}

export function SessionListBlock({
  sessions,
  ctx,
  emptyLabel,
  collapsibleLimit,
  indented = true,
}: {
  sessions: SessionSummary[];
  ctx: SidebarContextValue;
  emptyLabel?: string;
  collapsibleLimit?: number;
  indented?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  if (sessions.length === 0) {
    return emptyLabel ? (
      <div className={cn("px-2.5 py-2 text-footnote text-sidebar-muted", indented && "pl-5")}>
        {emptyLabel}
      </div>
    ) : null;
  }

  const limit = collapsibleLimit ?? sessions.length;
  const shouldTruncate = !ctx.searchQuery.trim() && !expanded && sessions.length > limit;
  const visible = shouldTruncate ? sessions.slice(0, limit) : sessions;

  return (
    <div className={cn("space-y-0.5", indented && "pl-3")}>
      {visible.map((session) => (
        <SessionRow
          key={session.sessionId}
          session={session}
          active={ctx.activeView === "chat" && session.sessionId === ctx.activeSessionId}
          showRelativeTime={ctx.showRelativeTime}
          folders={ctx.folders}
          onSelect={() => {
            ctx.onSelectView?.("chat");
            void ctx.onSelectSession(session.sessionId);
            ctx.closeMobileDrawer();
          }}
          onRename={(title) => ctx.onRenameSession(session.sessionId, title)}
          onArchive={(archived) => ctx.onArchiveSession(session.sessionId, archived)}
          onPin={(pinned) => ctx.onPinSession(session.sessionId, pinned)}
          onDelete={() => ctx.onDeleteSession(session.sessionId)}
          onMoveToFolder={
            ctx.onMoveSessionToFolder
              ? (folderId) =>
                  ctx.onMoveSessionToFolder?.(session.sessionId, folderId) ?? Promise.resolve()
              : undefined
          }
        />
      ))}
      {!ctx.searchQuery.trim() && collapsibleLimit && sessions.length > collapsibleLimit && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-2.5 py-1.5 text-footnote text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
        >
          {expanded ? "收起" : `展开更多 (${sessions.length - collapsibleLimit})`}
        </button>
      )}
    </div>
  );
}

let initialized = false;

/**
 * Registers the default Coco sidebar modules using the same public registry API
 * that future extensions (e.g. Memory, Daily Notes, Schedules, Workspaces, Artifacts)
 * will use.
 */
export function ensureBuiltInSidebarModules(): void {
  if (initialized) return;
  initialized = true;

  registerSidebarNavItem({
    id: "new_chat",
    label: "新对话",
    description: "开启一个独立的并发对话会话",
    icon: SquarePen,
    defaultVisible: true,
    order: 10,
    onSelect: (ctx) => {
      ctx.onSelectView?.("chat");
      void ctx.onCreateSession();
      ctx.closeMobileDrawer();
    },
  });

  registerSidebarNavItem({
    id: "schedules",
    label: "定时任务",
    description: "管理任务调度触发器、启停状态与运行记录",
    icon: Clock,
    defaultVisible: true,
    order: 18,
    ownerId: "builtin",
    hideHeaderTitle: true,
    renderView: (viewCtx) => (
      <SchedulesPanel
        sessions={viewCtx?.sessions}
        models={viewCtx?.models}
        onOpenSession={viewCtx?.onSelectSession}
        onManageProviders={viewCtx ? () => viewCtx.onOpenSettings("providers") : undefined}
      />
    ),
    isActive: (ctx) => ctx.activeView === "schedules",
    onSelect: (ctx) => {
      ctx.onSelectView?.("schedules");
      ctx.closeMobileDrawer();
    },
  });

  registerSidebarNavItem({
    id: "search",
    label: "搜索",
    description: "按标题快速检索本地会话",
    icon: Search,
    shortcut: "⌘K",
    defaultVisible: true,
    order: 20,
    isActive: (ctx) => ctx.isSearchOpen,
    onSelect: (ctx) => {
      ctx.setSearchOpen(true);
      ctx.closeMobileDrawer();
    },
  });

  registerSidebarSection({
    id: "pinned_sessions",
    label: "已置顶",
    description: "置顶的重要对话，始终排在顶部",
    icon: Pin,
    defaultVisible: true,
    defaultCollapsed: false,
    order: 10,
    hideWhenEmpty: true,
    headerVariant: "label",
    getCount: (ctx) =>
      filterSessions(
        ctx.sessions.filter((s) => !s.archived && s.pinned),
        ctx.searchQuery,
        ctx.sessionFilter,
      ).length,
    render: ({ ctx }) => {
      const items = filterSessions(
        ctx.sessions.filter((s) => !s.archived && s.pinned),
        ctx.searchQuery,
        ctx.sessionFilter,
      );
      return <SessionListBlock sessions={items} ctx={ctx} />;
    },
  });

  registerSidebarSection({
    id: "active_sessions",
    label: "对话",
    description: "进行中的全部并发会话列表",
    icon: MessageSquare,
    defaultVisible: true,
    defaultCollapsed: false,
    order: 20,
    headerVariant: "label",
    getCount: (ctx) => {
      const folderIds = new Set((ctx.folders ?? []).map((f) => f.folderId));
      return filterSessions(
        ctx.sessions.filter(
          (s) => !s.archived && !s.pinned && (!s.groupId || !folderIds.has(s.groupId)),
        ),
        ctx.searchQuery,
        ctx.sessionFilter,
      ).length;
    },
    render: ({ ctx }) => {
      const folderIds = new Set((ctx.folders ?? []).map((f) => f.folderId));
      const items = filterSessions(
        ctx.sessions.filter(
          (s) => !s.archived && !s.pinned && (!s.groupId || !folderIds.has(s.groupId)),
        ),
        ctx.searchQuery,
        ctx.sessionFilter,
      );
      return (
        <SessionListBlock
          sessions={items}
          ctx={ctx}
          emptyLabel={
            ctx.searchQuery.trim()
              ? "没有匹配的对话"
              : ctx.sessionFilter === "unread"
                ? "暂无未读对话"
                : "暂无对话"
          }
          collapsibleLimit={DEFAULT_VISIBLE_SESSIONS_LIMIT}
        />
      );
    },
  });

  registerSidebarSection({
    id: "archived_sessions",
    label: "已完成",
    description: "归档后的历史对话，默认折叠",
    icon: Archive,
    defaultVisible: true,
    defaultCollapsed: true,
    order: 90,
    hideWhenEmpty: true,
    headerVariant: "disclosure",
    getCount: (ctx) =>
      filterSessions(
        ctx.sessions.filter((s) => s.archived),
        ctx.searchQuery,
      ).length,
    render: ({ ctx }) => {
      const items = filterSessions(
        ctx.sessions.filter((s) => s.archived),
        ctx.searchQuery,
      );
      return <SessionListBlock sessions={items} ctx={ctx} />;
    },
  });
}
