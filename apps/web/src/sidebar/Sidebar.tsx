import {
  ChevronDown,
  ChevronRight,
  LogOut,
  PanelLeftClose,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SessionSummary } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import type { SettingsTabId } from "@/settings/SettingsDialog";
import { ensureBuiltInSidebarModules } from "./builtInModules";
import {
  getAllSidebarNavItems,
  getAllSidebarSections,
  getSidebarRegistryVersion,
  orderByIds,
  subscribeSidebarRegistry,
} from "./registry";
import type { SidebarContextValue, SidebarPreferences, WorkspaceView } from "./types";

ensureBuiltInSidebarModules();

export function Sidebar({
  prefs,
  onChangePrefs,
  mobileOpen,
  onCloseMobile,
  sessions,
  activeSessionId,
  activeView = "chat",
  onSelectView,
  searchOpen,
  onSetSearchOpen,
  authRequired,
  hasConfiguredModel,
  onOpenSettings,
  onLogout,
  onCreateSession,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onPinSession,
  onDeleteSession,
}: {
  prefs: SidebarPreferences;
  onChangePrefs: (next: SidebarPreferences) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  sessions: SessionSummary[];
  activeSessionId: string;
  activeView?: WorkspaceView;
  onSelectView?: (view: WorkspaceView) => void;
  searchOpen: boolean;
  onSetSearchOpen: (open: boolean) => void;
  authRequired: boolean;
  hasConfiguredModel: boolean;
  onOpenSettings: (tab?: SettingsTabId) => void;
  onLogout: () => Promise<void>;
  onCreateSession: () => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSyncExternalStore(subscribeSidebarRegistry, getSidebarRegistryVersion);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const ctx: SidebarContextValue = {
    sessions,
    activeSessionId,
    activeView,
    onSelectView,
    searchQuery,
    isSearchOpen: searchOpen,
    setSearchOpen: onSetSearchOpen,
    setSearchQuery,
    onCreateSession,
    onSelectSession,
    onRenameSession,
    onArchiveSession,
    onPinSession,
    onDeleteSession,
    closeMobileDrawer: onCloseMobile,
  };

  const navItems = orderByIds(getAllSidebarNavItems(), prefs.navOrder).filter(
    (item) => !prefs.hiddenNavIds.includes(item.id),
  );
  const sections = orderByIds(getAllSidebarSections(), prefs.sectionOrder).filter(
    (section) => !prefs.hiddenSectionIds.includes(section.id),
  );

  const toggleSectionCollapsed = (id: string) => {
    const next = prefs.collapsedSectionIds.includes(id)
      ? prefs.collapsedSectionIds.filter((s) => s !== id)
      : [...prefs.collapsedSectionIds, id];
    onChangePrefs({ ...prefs, collapsedSectionIds: next });
  };

  const sidebarBody = (
    <aside className="coco-glass-sidebar flex h-full w-[256px] shrink-0 flex-col border-r border-sidebar-border text-sidebar-foreground select-none">
      {/* Lody-style single-row sidebar header: brand mark on left, compact toggle on right */}
      <div className="coco-sidebar-topbar coco-drag-region flex h-11 shrink-0 items-center justify-between px-3">
        <span className="coco-sidebar-brand text-[14px] font-semibold tracking-[-0.02em] text-sidebar-foreground">
          Coco
        </span>
        <button
          type="button"
          title="收起侧边栏 (⌘B)"
          aria-label="收起侧边栏"
          onClick={() => {
            if (mobileOpen) {
              onCloseMobile();
            } else {
              onChangePrefs({ ...prefs, collapsed: true });
            }
          }}
          className="coco-no-drag inline-flex h-10 w-10 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground md:h-7 md:w-7 cursor-pointer"
        >
          <PanelLeftClose className="h-[15px] w-[15px]" />
        </button>
      </div>

      {/* Extensible top nav items (clean icon + label rows) */}
      {navItems.length > 0 && (
        <nav className="shrink-0 space-y-0.5 px-2 pb-2.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.isActive?.(ctx) ?? false;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => item.onSelect(ctx)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13px] transition-colors cursor-pointer",
                  active
                    ? "coco-glass-active-pill text-sidebar-foreground"
                    : "text-sidebar-foreground/85 hover:bg-sidebar-hover hover:text-sidebar-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0 text-sidebar-muted" />
                <span className="flex-1 truncate text-left">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Expandable search input (unified recessed field well) */}
      {searchOpen && (
        <div className="shrink-0 px-2 pb-2.5">
          <div className="coco-field-well flex items-center gap-1.5 rounded-lg px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-sidebar-muted" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearchQuery("");
                  onSetSearchOpen(false);
                }
              }}
              placeholder="搜索对话..."
              className="min-w-0 flex-1 bg-transparent text-xs text-sidebar-foreground outline-none placeholder:text-sidebar-muted"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="清空搜索"
                className="text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Extensible scrollable sections */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="space-y-4">
          {sections.map((section) => {
            const count = section.getCount?.(ctx);
            const isCollapsed = prefs.collapsedSectionIds.includes(section.id);

            // Auto-hide empty pinned section so the sidebar stays calm.
            if (section.id === "pinned_sessions" && (count ?? 0) === 0) {
              return null;
            }

            if (section.headerVariant === "disclosure") {
              return (
                <div key={section.id} className="pt-1">
                  <button
                    type="button"
                    onClick={() => toggleSectionCollapsed(section.id)}
                    className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
                  >
                    <span>{section.label}</span>
                    {count !== undefined && (
                      <span className="tabular-nums opacity-80">{count}</span>
                    )}
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {!isCollapsed && (
                    <div className="mt-0.5">
                      {section.render({
                        ctx,
                        collapsed: isCollapsed,
                        onToggleCollapse: () => toggleSectionCollapsed(section.id),
                      })}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div key={section.id}>
                <button
                  type="button"
                  onClick={() => toggleSectionCollapsed(section.id)}
                  className="mb-1 flex w-full items-center justify-between px-2.5 py-0.5 text-[11px] font-medium text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    {section.label}
                    {isCollapsed && count !== undefined && (
                      <span className="tabular-nums opacity-75">{count}</span>
                    )}
                  </span>
                  {isCollapsed && <ChevronRight className="h-3 w-3" />}
                </button>
                {!isCollapsed &&
                  section.render({
                    ctx,
                    collapsed: isCollapsed,
                    onToggleCollapse: () => toggleSectionCollapsed(section.id),
                  })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Minimal Lody-style footer: avatar + name on left, settings gear on right (no divider) */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <button
          type="button"
          onClick={() => onOpenSettings(hasConfiguredModel ? "preferences" : "providers")}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-sidebar-hover cursor-pointer"
          title={hasConfiguredModel ? "Coco 设置" : "尚未配置 DeepSeek API Key"}
        >
          <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
            C
            {!hasConfiguredModel && (
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-sidebar" />
            )}
          </div>
          <span className="truncate text-[13px] font-medium text-sidebar-foreground">Coco</span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {authRequired && (
            <button
              type="button"
              onClick={() => void onLogout()}
              title="退出登录"
              aria-label="退出登录"
              className="rounded-lg p-1.5 text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenSettings("preferences")}
            title="设置"
            aria-label="设置"
            className="rounded-lg p-1.5 text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop edge-to-edge collapsible sidebar */}
      <div
        className={cn(
          "hidden h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out md:block",
          prefs.collapsed ? "w-0" : "w-[256px]",
        )}
        aria-hidden={prefs.collapsed}
      >
        {!prefs.collapsed && sidebarBody}
      </div>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/28 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarBody}</div>
        </div>
      )}
    </>
  );
}
