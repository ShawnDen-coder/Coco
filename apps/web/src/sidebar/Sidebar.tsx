import { ChevronDown, ChevronRight, LogOut, Settings, SquarePaddingLeft } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CocoLogo } from "@/components/CocoLogo";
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
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  type SidebarContextValue,
  type SidebarPreferences,
  type WorkspaceView,
} from "./types";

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
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const latestPrefsRef = useRef(prefs);
  latestPrefsRef.current = prefs;
  useSyncExternalStore(subscribeSidebarRegistry, getSidebarRegistryVersion);

  const activeWidth = dragWidth ?? clampSidebarWidth(prefs.width);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = clampSidebarWidth(latestPrefsRef.current.width);
    let lastWidth = startWidth;
    setDragWidth(startWidth);

    const onMove = (moveEvent: PointerEvent) => {
      lastWidth = clampSidebarWidth(startWidth + (moveEvent.clientX - startX));
      setDragWidth(lastWidth);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragCleanupRef.current = null;
    };
    const onUp = () => {
      cleanup();
      setDragWidth(null);
      onChangePrefs({ ...latestPrefsRef.current, width: lastWidth });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    dragCleanupRef.current = cleanup;
  };

  const handleResizeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onChangePrefs({ ...prefs, width: clampSidebarWidth(activeWidth - step) });
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onChangePrefs({ ...prefs, width: clampSidebarWidth(activeWidth + step) });
    } else if (e.key === "Home") {
      e.preventDefault();
      onChangePrefs({ ...prefs, width: SIDEBAR_MIN_WIDTH });
    } else if (e.key === "End") {
      e.preventDefault();
      onChangePrefs({ ...prefs, width: SIDEBAR_MAX_WIDTH });
    }
  };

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

  const renderSidebarBody = (isMobile: boolean) => (
    <aside
      style={isMobile ? undefined : { width: activeWidth }}
      className={cn(
        "coco-glass-sidebar flex h-full shrink-0 flex-col border-r border-sidebar-border text-sidebar-foreground select-none",
        isMobile && "w-[280px] max-w-[85vw]",
      )}
    >
      {/* Lody-style single-row sidebar header: compact 40px top datum */}
      <div className="coco-sidebar-topbar coco-drag-region flex h-10 shrink-0 items-center justify-between px-3">
        <span className="coco-sidebar-brand text-[13px] font-semibold tracking-[-0.02em] text-sidebar-foreground">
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
          className="coco-no-drag inline-flex h-9 w-9 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground md:h-7 md:w-7 cursor-pointer"
        >
          <SquarePaddingLeft className="h-[15px] w-[15px]" />
        </button>
      </div>

      {/* Extensible top nav items (crisp compact desktop rows) */}
      {navItems.length > 0 && (
        <nav className="shrink-0 space-y-0.5 px-2 pb-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.isActive?.(ctx) ?? false;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => item.onSelect(ctx)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-[5px] text-[13px] leading-[18px] transition-colors cursor-pointer",
                  active
                    ? "coco-glass-active-pill text-sidebar-foreground"
                    : "text-sidebar-foreground/85 hover:bg-sidebar-hover hover:text-sidebar-foreground",
                )}
              >
                <Icon className="h-[15px] w-[15px] shrink-0 text-sidebar-muted" />
                <span className="flex-1 truncate text-left">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Extensible scrollable sections */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div className="space-y-3">
          {sections.map((section) => {
            const count = section.getCount?.(ctx);
            const isCollapsed = prefs.collapsedSectionIds.includes(section.id);

            if (section.hideWhenEmpty && (count ?? 0) === 0) {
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
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-2.5">
        <button
          type="button"
          onClick={() => onOpenSettings(hasConfiguredModel ? "preferences" : "providers")}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-sidebar-hover cursor-pointer"
          title={hasConfiguredModel ? "Coco 设置" : "尚未配置 DeepSeek API Key"}
        >
          <div className="relative flex h-7 w-7 shrink-0 items-center justify-center">
            <CocoLogo size={26} />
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
      {/* Desktop edge-to-edge collapsible & resizable sidebar */}
      <div
        style={{ width: prefs.collapsed ? 0 : activeWidth }}
        className={cn(
          "relative hidden h-full shrink-0 md:block",
          dragWidth === null && "transition-[width] duration-200 ease-out",
          prefs.collapsed && "overflow-hidden",
        )}
        aria-hidden={prefs.collapsed}
      >
        {!prefs.collapsed && (
          <>
            {renderSidebarBody(false)}
            {/* biome-ignore lint/a11y/useSemanticElements: vertical splitter resize handle */}
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="调整侧边栏宽度"
              aria-valuemin={SIDEBAR_MIN_WIDTH}
              aria-valuemax={SIDEBAR_MAX_WIDTH}
              aria-valuenow={activeWidth}
              title="拖拽调整宽度（双击重置）"
              onPointerDown={handleResizePointerDown}
              onDoubleClick={() => onChangePrefs({ ...prefs, width: SIDEBAR_DEFAULT_WIDTH })}
              onKeyDown={handleResizeKeyDown}
              className={cn(
                "coco-no-drag absolute -right-[3px] top-0 z-20 h-full w-[6px] cursor-col-resize outline-none",
                "after:absolute after:inset-y-0 after:left-[2px] after:w-[2px] after:transition-colors",
                dragWidth !== null
                  ? "after:bg-ring"
                  : "hover:after:bg-ring/55 focus-visible:after:bg-ring",
              )}
            />
          </>
        )}
      </div>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/28 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{renderSidebarBody(true)}</div>
        </div>
      )}
    </>
  );
}
