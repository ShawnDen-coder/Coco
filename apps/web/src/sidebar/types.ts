import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { SessionSummary } from "@/lib/orpc";

/**
 * Shared context passed to extensible sidebar nav items and sections.
 * Future data sources (e.g. Memory / Daily Notes, Schedules, Workspaces, Artifacts)
 * can plug into the sidebar without modifying `Sidebar.tsx`.
 */
export const BUILT_IN_WORKSPACE_VIEWS = {
  chat: "chat",
  schedules: "schedules",
  extensions: "extensions",
} as const;

export type WorkspaceView = string;

export interface SidebarContextValue {
  sessions: SessionSummary[];
  activeSessionId: string;
  activeView?: WorkspaceView;
  onSelectView?: (view: WorkspaceView) => void;
  searchQuery: string;
  isSearchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  onCreateSession: () => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  closeMobileDrawer: () => void;
}

export interface SidebarNavItemDefinition {
  id: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  shortcut?: string;
  defaultVisible: boolean;
  order: number;
  ownerId?: string;
  /** Optional main workspace view rendered when this nav item is selected. */
  renderView?: () => ReactNode;
  /** Optional custom handler; receives the sidebar context. */
  onSelect: (ctx: SidebarContextValue) => void;
  /** Optional predicate to highlight the item as currently active. */
  isActive?: (ctx: SidebarContextValue) => boolean;
}

export interface SidebarSectionRenderProps {
  ctx: SidebarContextValue;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export interface SidebarSectionDefinition {
  id: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
  defaultVisible: boolean;
  defaultCollapsed: boolean;
  order: number;
  ownerId?: string;
  /** Optional dynamic count badge displayed in the section header. */
  getCount?: (ctx: SidebarContextValue) => number;
  /** Hide the entire section when `getCount(ctx)` returns 0. */
  hideWhenEmpty?: boolean;
  /** Optional header style variant: "label" (like "对话") or "disclosure" (like "已完成 5 >"). */
  headerVariant?: "label" | "disclosure";
  render: (props: SidebarSectionRenderProps) => ReactNode;
}

export const SIDEBAR_DEFAULT_WIDTH = 280;
export const SIDEBAR_MIN_WIDTH = 216;
export const SIDEBAR_MAX_WIDTH = 440;

export function clampSidebarWidth(width: number | undefined): number {
  if (typeof width !== "number" || !Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, width)));
}

export interface SidebarPreferences {
  version: 1;
  collapsed: boolean;
  width?: number;
  navOrder: string[];
  hiddenNavIds: string[];
  sectionOrder: string[];
  hiddenSectionIds: string[];
  collapsedSectionIds: string[];
}
