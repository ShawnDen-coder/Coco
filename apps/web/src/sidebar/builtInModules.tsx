import {
  Blocks,
  Clock,
  Database,
  MessageSquare,
  Pin,
  Search,
  ShieldCheck,
  SquarePen,
} from "lucide-react";
import { lazy, useState } from "react";
import { DEFAULT_VISIBLE_SESSIONS_LIMIT } from "@/lib/constants";
import type { SessionSummary } from "@/lib/orpc";
import { registerSidebarNavItem, registerSidebarSection } from "./registry";
import { SessionRow } from "./SessionRow";
import type { SidebarContextValue } from "./types";

const DatasetsPanel = lazy(() =>
  import("@/components/panels/DatasetsPanel").then((m) => ({ default: m.DatasetsPanel })),
);
const SchedulesPanel = lazy(() =>
  import("@/components/panels/SchedulesPanel").then((m) => ({ default: m.SchedulesPanel })),
);
const GovernancePanel = lazy(() =>
  import("@/components/panels/GovernancePanel").then((m) => ({ default: m.GovernancePanel })),
);
const ExtensionsPanel = lazy(() =>
  import("@/components/panels/ExtensionsPanel").then((m) => ({ default: m.ExtensionsPanel })),
);

function filterSessions(sessions: SessionSummary[], query: string): SessionSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return sessions;
  return sessions.filter((s) => s.title.toLowerCase().includes(q));
}

function SessionListBlock({
  sessions,
  ctx,
  emptyLabel,
  collapsibleLimit,
}: {
  sessions: SessionSummary[];
  ctx: SidebarContextValue;
  emptyLabel?: string;
  collapsibleLimit?: number;
}) {
  const [expanded, setExpanded] = useState(false);

  if (sessions.length === 0) {
    return emptyLabel ? (
      <div className="px-2.5 py-2 text-xs text-sidebar-muted">{emptyLabel}</div>
    ) : null;
  }

  const limit = collapsibleLimit ?? sessions.length;
  const shouldTruncate = !ctx.searchQuery.trim() && !expanded && sessions.length > limit;
  const visible = shouldTruncate ? sessions.slice(0, limit) : sessions;

  return (
    <div className="space-y-0.5">
      {visible.map((session) => (
        <SessionRow
          key={session.sessionId}
          session={session}
          active={session.sessionId === ctx.activeSessionId}
          onSelect={() => {
            ctx.onSelectView?.("chat");
            void ctx.onSelectSession(session.sessionId);
            ctx.closeMobileDrawer();
          }}
          onRename={(title) => ctx.onRenameSession(session.sessionId, title)}
          onArchive={(archived) => ctx.onArchiveSession(session.sessionId, archived)}
          onPin={(pinned) => ctx.onPinSession(session.sessionId, pinned)}
          onDelete={() => ctx.onDeleteSession(session.sessionId)}
        />
      ))}
      {!ctx.searchQuery.trim() && collapsibleLimit && sessions.length > collapsibleLimit && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-2.5 py-1.5 text-xs text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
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
    id: "datasets",
    label: "数据集",
    description: "查看连接器健康状态、数据集新鲜度与快照预览",
    icon: Database,
    defaultVisible: true,
    order: 15,
    ownerId: "builtin",
    renderView: () => <DatasetsPanel />,
    isActive: (ctx) => ctx.activeView === "datasets",
    onSelect: (ctx) => {
      ctx.onSelectView?.("datasets");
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
    renderView: () => <SchedulesPanel />,
    isActive: (ctx) => ctx.activeView === "schedules",
    onSelect: (ctx) => {
      ctx.onSelectView?.("schedules");
      ctx.closeMobileDrawer();
    },
  });

  registerSidebarNavItem({
    id: "governance",
    label: "治理",
    description: "查看持久化审批、变更单核验与预授权策略",
    icon: ShieldCheck,
    defaultVisible: true,
    order: 19,
    ownerId: "builtin",
    renderView: () => <GovernancePanel />,
    isActive: (ctx) => ctx.activeView === "governance",
    onSelect: (ctx) => {
      ctx.onSelectView?.("governance");
      ctx.closeMobileDrawer();
    },
  });

  registerSidebarNavItem({
    id: "extensions",
    label: "扩展",
    description: "管理声明式扩展包版本、回滚与异常发现队列",
    icon: Blocks,
    defaultVisible: true,
    order: 19.5,
    ownerId: "builtin",
    renderView: () => <ExtensionsPanel />,
    isActive: (ctx) => ctx.activeView === "extensions",
    onSelect: (ctx) => {
      ctx.onSelectView?.("extensions");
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
      ctx.setSearchOpen(!ctx.isSearchOpen);
      if (ctx.isSearchOpen) ctx.setSearchQuery("");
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
    headerVariant: "label",
    getCount: (ctx) =>
      filterSessions(
        ctx.sessions.filter((s) => !s.archived && s.pinned),
        ctx.searchQuery,
      ).length,
    render: ({ ctx }) => {
      const items = filterSessions(
        ctx.sessions.filter((s) => !s.archived && s.pinned),
        ctx.searchQuery,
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
    getCount: (ctx) =>
      filterSessions(
        ctx.sessions.filter((s) => !s.archived && !s.pinned),
        ctx.searchQuery,
      ).length,
    render: ({ ctx }) => {
      const items = filterSessions(
        ctx.sessions.filter((s) => !s.archived && !s.pinned),
        ctx.searchQuery,
      );
      return (
        <SessionListBlock
          sessions={items}
          ctx={ctx}
          emptyLabel={ctx.searchQuery.trim() ? "没有匹配的对话" : "暂无对话"}
          collapsibleLimit={DEFAULT_VISIBLE_SESSIONS_LIMIT}
        />
      );
    },
  });

  registerSidebarSection({
    id: "archived_sessions",
    label: "已完成",
    description: "归档后的历史对话，默认折叠",
    defaultVisible: true,
    defaultCollapsed: true,
    order: 90,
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
      return (
        <SessionListBlock
          sessions={items}
          ctx={ctx}
          emptyLabel={ctx.searchQuery.trim() ? "没有匹配的归档" : "暂无已归档对话"}
        />
      );
    },
  });
}
