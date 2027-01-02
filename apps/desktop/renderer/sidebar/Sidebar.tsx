import { Popover } from "@base-ui/react/popover";
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  FolderPlus,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Settings,
  SlidersHorizontal,
  SquarePaddingLeft,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CocoLogo } from "@/components/CocoLogo";
import { Switch } from "@/components/ui/switch";
import type { SessionSummary, WorkspaceFolderDto } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import type { SettingsTabId } from "@/settings/destination";
import { ensureBuiltInSidebarModules, filterSessions, SessionListBlock } from "./builtInModules";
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
  folders = [],
  activeSessionId,
  activeView = "chat",
  onSelectView,
  searchOpen,
  onSetSearchOpen,
  hasConfiguredModel,
  onOpenSettings,
  onCreateSession,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onPinSession,
  onDeleteSession,
  onMarkAllRead,
  onCreateFolder,
  onRenameFolder,
  onToggleFolderCollapsed,
  onDeleteFolder,
}: {
  prefs: SidebarPreferences;
  onChangePrefs: (next: SidebarPreferences) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  sessions: SessionSummary[];
  folders?: WorkspaceFolderDto[];
  activeSessionId: string;
  activeView?: WorkspaceView;
  onSelectView?: (view: WorkspaceView) => void;
  searchOpen: boolean;
  onSetSearchOpen: (open: boolean) => void;
  hasConfiguredModel: boolean;
  onOpenSettings: (tab?: SettingsTabId) => void;
  onCreateSession: (groupId?: string) => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onMarkAllRead?: () => Promise<void>;
  onCreateFolder?: (path: string, name?: string) => Promise<WorkspaceFolderDto | undefined>;
  onRenameFolder?: (folderId: string, name: string) => Promise<void>;
  onToggleFolderCollapsed?: (folderId: string, collapsed: boolean) => Promise<void>;
  onDeleteFolder?: (folderId: string) => Promise<void>;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [sessionFilter, setSessionFilter] = useState<"all" | "unread">("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");
  const editFolderInputRef = useRef<HTMLInputElement>(null);
  const [openFolderMenuId, setOpenFolderMenuId] = useState<string | null>(null);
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

  const showRelativeTime = prefs.showRelativeTime !== false;
  const unreadCount = sessions.filter((s) => !s.archived && s.unread).length;

  const ctx: SidebarContextValue = {
    sessions,
    folders,
    activeSessionId,
    activeView,
    onSelectView,
    searchQuery,
    sessionFilter,
    showRelativeTime,
    isSearchOpen: searchOpen,
    setSearchOpen: onSetSearchOpen,
    setSearchQuery,
    onCreateSession,
    onSelectSession,
    onRenameSession,
    onArchiveSession,
    onPinSession,
    onDeleteSession,
    onMarkAllRead,
    closeMobileDrawer: onCloseMobile,
  };

  useEffect(() => {
    if (editingFolderId) {
      editFolderInputRef.current?.focus();
      editFolderInputRef.current?.select();
    }
  }, [editingFolderId]);

  const handleAddWorkspaceFolder = async () => {
    if (!onCreateFolder) return;
    const picked = await window.cocoDesktop?.pickDirectory?.();
    if (!picked) return;
    await onCreateFolder(picked);
  };

  const submitRenameFolder = async (folderId: string, e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = editingFolderName.trim();
    setEditingFolderId(null);
    if (!trimmed || !onRenameFolder) return;
    await onRenameFolder(folderId, trimmed);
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
        <span className="coco-sidebar-brand text-subheadline font-semibold text-sidebar-foreground">
          Coco
        </span>
        <button
          type="button"
          title="收起侧边栏 (⌘B)"
          aria-label="收起侧边栏"
          aria-pressed={true}
          onClick={() => {
            if (mobileOpen) {
              onCloseMobile();
            } else {
              onChangePrefs({ ...prefs, collapsed: true });
            }
          }}
          className="coco-no-drag inline-flex h-9 w-9 items-center justify-center rounded-md bg-sidebar-active/70 text-sidebar-foreground transition-colors hover:bg-sidebar-active md:h-7 md:w-7 cursor-pointer"
        >
          <SquarePaddingLeft className="h-[15px] w-[15px]" />
        </button>
      </div>

      {/* Extensible top nav items (crisp compact desktop rows) */}
      {navItems.length > 0 && (
        <nav className="shrink-0 space-y-0.5 px-2 pb-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.isActive?.(ctx) ?? false;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => item.onSelect(ctx)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-[5px] text-subheadline leading-row transition-colors cursor-pointer",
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
                    className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-footnote text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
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
                <div className="mb-1 flex items-center justify-between gap-1 px-2.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => toggleSectionCollapsed(section.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-caption font-medium text-sidebar-muted hover:text-sidebar-foreground cursor-pointer"
                  >
                    <span className="truncate">{section.label}</span>
                    {sessionFilter === "unread" && section.id === "active_sessions" && (
                      <span className="shrink-0 text-progress">· 仅未读</span>
                    )}
                    {isCollapsed && count !== undefined && (
                      <span className="tabular-nums opacity-75">{count}</span>
                    )}
                    {isCollapsed && <ChevronRight className="h-3 w-3 shrink-0" />}
                  </button>

                  {section.id === "active_sessions" && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onCreateFolder && (
                        <button
                          type="button"
                          aria-label="添加工作目录"
                          title="添加工作目录"
                          onClick={() => void handleAddWorkspaceFolder()}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
                        >
                          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <Popover.Root open={filterOpen} onOpenChange={setFilterOpen}>
                        <Popover.Trigger
                          type="button"
                          aria-label="视图与筛选"
                          title="视图与筛选"
                          className={cn(
                            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer",
                            sessionFilter === "unread" && "text-progress",
                          )}
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        </Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Positioner
                            side="bottom"
                            align="end"
                            sideOffset={6}
                            className="z-50"
                          >
                            <Popover.Popup className="coco-glass-popover w-56 rounded-xl p-1.5 text-footnote shadow-lg">
                              <div className="px-2 py-1 text-caption text-muted-foreground">
                                会话筛选
                              </div>
                              <div className="grid grid-cols-2 gap-1 px-1 pb-1.5">
                                {(
                                  [
                                    ["all", "全部"],
                                    ["unread", unreadCount > 0 ? `未读 ${unreadCount}` : "未读"],
                                  ] as const
                                ).map(([value, label]) => (
                                  <button
                                    key={value}
                                    type="button"
                                    aria-pressed={sessionFilter === value}
                                    onClick={() => setSessionFilter(value)}
                                    className={cn(
                                      "rounded-md px-2 py-1 text-caption transition-colors tabular-nums cursor-pointer",
                                      sessionFilter === value
                                        ? "bg-muted font-medium text-foreground"
                                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                                    )}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>

                              <div className="my-1 border-t border-border/70" />

                              <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60">
                                <span
                                  id="sidebar-show-time-label"
                                  className="flex items-center gap-2 text-foreground/90"
                                >
                                  <Clock
                                    className="h-3.5 w-3.5 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                  显示时间
                                </span>
                                <Switch
                                  aria-labelledby="sidebar-show-time-label"
                                  checked={showRelativeTime}
                                  onCheckedChange={(checked) =>
                                    onChangePrefs({ ...prefs, showRelativeTime: checked })
                                  }
                                />
                              </div>

                              {onMarkAllRead && (
                                <>
                                  <div className="my-1 border-t border-border/70" />
                                  <button
                                    type="button"
                                    disabled={unreadCount === 0}
                                    onClick={() => {
                                      setFilterOpen(false);
                                      void onMarkAllRead();
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-foreground/90 transition-colors hover:bg-muted/60 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                  >
                                    <CheckCheck
                                      className="h-3.5 w-3.5 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                    <span className="flex-1">全部标为已读</span>
                                    {unreadCount > 0 && (
                                      <span className="text-caption text-muted-foreground tabular-nums">
                                        {unreadCount}
                                      </span>
                                    )}
                                  </button>
                                </>
                              )}
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      </Popover.Root>
                    </div>
                  )}
                </div>

                {section.id === "active_sessions" && folders.length > 0 && (
                  <div className="mb-2 space-y-1">
                    {folders.map((folder) => {
                      const items = filterSessions(
                        sessions.filter(
                          (s) => !s.archived && !s.pinned && s.groupId === folder.folderId,
                        ),
                        searchQuery,
                        sessionFilter,
                      );
                      if (sessionFilter === "unread" && items.length === 0) return null;
                      const isEditing = editingFolderId === folder.folderId;
                      return (
                        <div key={folder.folderId}>
                          {isEditing ? (
                            <form
                              onSubmit={(e) => void submitRenameFolder(folder.folderId, e)}
                              className="flex items-center gap-1 rounded-lg bg-sidebar-active px-2 py-1"
                            >
                              <Folder
                                className="h-3.5 w-3.5 shrink-0 text-sidebar-muted"
                                aria-hidden="true"
                              />
                              <input
                                ref={editFolderInputRef}
                                value={editingFolderName}
                                onChange={(e) => setEditingFolderName(e.target.value)}
                                aria-label="重命名文件夹"
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") setEditingFolderId(null);
                                }}
                                className="min-w-0 flex-1 rounded bg-background px-1.5 py-0.5 text-footnote text-foreground outline-none ring-1 ring-border focus:ring-ring"
                              />
                              <button
                                type="submit"
                                aria-label="保存文件夹名称"
                                className="rounded p-1 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label="取消重命名"
                                onClick={() => setEditingFolderId(null)}
                                className="rounded p-1 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </form>
                          ) : (
                            <div className="group/folder flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-sidebar-hover">
                              <button
                                type="button"
                                aria-expanded={!folder.collapsed}
                                onClick={() =>
                                  void onToggleFolderCollapsed?.(folder.folderId, !folder.collapsed)
                                }
                                onDoubleClick={() => {
                                  if (!onRenameFolder) return;
                                  setEditingFolderName(folder.name);
                                  setEditingFolderId(folder.folderId);
                                }}
                                title={folder.path}
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-subheadline font-medium text-sidebar-foreground/90 cursor-pointer"
                              >
                                {folder.collapsed ? (
                                  <Folder
                                    className="h-3.5 w-3.5 shrink-0 text-sidebar-muted"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <FolderOpen
                                    className="h-3.5 w-3.5 shrink-0 text-sidebar-muted"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                                {folder.collapsed && items.length > 0 && (
                                  <span className="shrink-0 text-caption text-sidebar-muted tabular-nums">
                                    {items.length}
                                  </span>
                                )}
                              </button>
                              <Popover.Root
                                open={openFolderMenuId === folder.folderId}
                                onOpenChange={(open) =>
                                  setOpenFolderMenuId(open ? folder.folderId : null)
                                }
                              >
                                <Popover.Trigger
                                  type="button"
                                  aria-label={`文件夹「${folder.name}」操作`}
                                  className={cn(
                                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sidebar-muted transition-opacity hover:bg-background/60 hover:text-sidebar-foreground cursor-pointer",
                                    openFolderMenuId === folder.folderId
                                      ? "opacity-100"
                                      : "opacity-0 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 [@media(hover:none)]:opacity-100",
                                  )}
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                </Popover.Trigger>
                                <Popover.Portal>
                                  <Popover.Positioner
                                    side="bottom"
                                    align="end"
                                    sideOffset={4}
                                    className="z-50"
                                  >
                                    <Popover.Popup className="coco-glass-popover w-40 rounded-xl p-1 text-footnote shadow-lg">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenFolderMenuId(null);
                                          onSelectView?.("chat");
                                          void onCreateSession(folder.folderId);
                                          onCloseMobile();
                                        }}
                                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted cursor-pointer"
                                      >
                                        <SquarePen className="h-3.5 w-3.5 text-muted-foreground" />
                                        新建对话
                                      </button>
                                      {onRenameFolder && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenFolderMenuId(null);
                                            setEditingFolderName(folder.name);
                                            setEditingFolderId(folder.folderId);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted cursor-pointer"
                                        >
                                          <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                                          重命名
                                        </button>
                                      )}
                                      {onDeleteFolder && (
                                        <>
                                          <div className="my-1 border-t border-border" />
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenFolderMenuId(null);
                                              if (
                                                window.confirm(
                                                  `确定移除工作目录「${folder.name}」吗？磁盘目录和对话记录不会被删除，里面的对话会移回「未分组」。`,
                                                )
                                              ) {
                                                void onDeleteFolder(folder.folderId);
                                              }
                                            }}
                                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 cursor-pointer"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            移除工作目录
                                          </button>
                                        </>
                                      )}
                                    </Popover.Popup>
                                  </Popover.Positioner>
                                </Popover.Portal>
                              </Popover.Root>
                            </div>
                          )}
                          {!folder.collapsed && (
                            <SessionListBlock sessions={items} ctx={ctx} indented />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {section.id === "active_sessions" && folders.length > 0
                  ? !isCollapsed &&
                    (() => {
                      const folderIds = new Set(folders.map((f) => f.folderId));
                      const ungroupedCount = filterSessions(
                        sessions.filter(
                          (s) =>
                            !s.archived && !s.pinned && (!s.groupId || !folderIds.has(s.groupId)),
                        ),
                        searchQuery,
                        sessionFilter,
                      ).length;
                      if (ungroupedCount === 0) return null;
                      const ungroupedId = "ungrouped_sessions";
                      const ungroupedCollapsed = prefs.collapsedSectionIds.includes(ungroupedId);
                      return (
                        <div className="mt-2 space-y-1">
                          <div className="group/folder flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-sidebar-hover">
                            <button
                              type="button"
                              aria-expanded={!ungroupedCollapsed}
                              onClick={() => toggleSectionCollapsed(ungroupedId)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-subheadline font-medium text-sidebar-foreground/90 cursor-pointer"
                            >
                              <MessageSquare
                                className="h-3.5 w-3.5 shrink-0 text-sidebar-muted"
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate">未分组</span>
                              {ungroupedCollapsed && (
                                <span className="shrink-0 text-caption text-sidebar-muted tabular-nums">
                                  {ungroupedCount}
                                </span>
                              )}
                            </button>
                          </div>
                          {!ungroupedCollapsed &&
                            section.render({
                              ctx,
                              collapsed: false,
                              onToggleCollapse: () => toggleSectionCollapsed(ungroupedId),
                            })}
                        </div>
                      );
                    })()
                  : !isCollapsed &&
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
          title={hasConfiguredModel ? "Coco 设置" : "连接 AI 提供方"}
        >
          <div className="relative flex h-7 w-7 shrink-0 items-center justify-center">
            <CocoLogo size={26} />
            {!hasConfiguredModel && (
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-sidebar" />
            )}
          </div>
          <span className="truncate text-subheadline font-medium text-sidebar-foreground">
            Coco
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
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
