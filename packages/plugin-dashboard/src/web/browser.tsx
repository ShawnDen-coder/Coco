import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  BOARD_THEME_META,
  BOARD_THEMES,
  cycleCardSize,
  type DashboardBoard,
  type DashboardCard,
  type DashboardCardKind,
  type DashboardFolder,
  type DashboardLayoutPreset,
  type DashboardThemeMode,
  formatBoardFileName,
  getBentoTileClass,
  moveArrayItem,
} from "../contract.js";
import { createBentoCardComponent } from "./bento-card.js";
import { createDashboardDialogs } from "./dialogs.js";
import { downloadBoardHtml } from "./export-html.js";
import { createFolderGlyphs } from "./folder-glyph.js";
import { getHigThemeVars, LAYOUT_SHORT_LABELS, useResolvedBoardTheme } from "./hig-theme.js";
import { createDashboardIcons } from "./icons.js";
import { type DashboardStoreInstance, useDashboardStore } from "./store.js";
import type { Host, ReactApi } from "./types.js";

const BOARD_DRAG_MIME = "application/x-coco-board";

function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

type ContextMenuState =
  | { kind: "canvas"; x: number; y: number }
  | { kind: "folder"; x: number; y: number; folder: DashboardFolder }
  | { kind: "board"; x: number; y: number; board: DashboardBoard }
  | null;

function clampMenu(x: number, y: number, width = 176, height = 268) {
  if (typeof window === "undefined") return { left: x, top: y };
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

export function createDashboardBrowser(
  React: ReactApi,
  host: Host,
  storeInstance: DashboardStoreInstance,
) {
  const icons = createDashboardIcons(React);
  const { CurvedFolderGraphic, BoardFileGraphic } = createFolderGlyphs(React);
  const BentoCard = createBentoCardComponent(React, host);
  const { FolderDialog, BoardDialog, CardDialog, ConfirmDialog } = createDashboardDialogs(React);

  return function DashboardBrowser() {
    const store = useDashboardStore(React, storeInstance);
    const [currentFolderId, setCurrentFolderId] = React.useState<string | null>(null);
    const [selectedBoardId, setSelectedBoardId] = React.useState<string | null>(null);
    const [floatingBoardId, setFloatingBoardId] = React.useState<string | null>(null);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [contextMenu, setContextMenu] = React.useState<ContextMenuState>(null);
    const menuRef = React.useRef<HTMLDivElement | null>(null);

    const [folderDialog, setFolderDialog] = React.useState<{
      mode: "create" | "edit";
      folder?: DashboardFolder;
    } | null>(null);
    const [boardDialog, setBoardDialog] = React.useState<{
      mode: "create" | "edit";
      board?: DashboardBoard;
      defaultFolderId?: string | null;
    } | null>(null);
    const [cardDialog, setCardDialog] = React.useState<{
      mode: "create" | "edit";
      card?: DashboardCard;
    } | null>(null);

    const [pendingDeleteFolder, setPendingDeleteFolder] = React.useState<DashboardFolder | null>(
      null,
    );
    const [pendingDeleteBoard, setPendingDeleteBoard] = React.useState<DashboardBoard | null>(null);
    const [pendingDeleteCard, setPendingDeleteCard] = React.useState<DashboardCard | null>(null);

    const [draggingCardId, setDraggingCardId] = React.useState<string | null>(null);
    const [dropTargetId, setDropTargetId] = React.useState<string | null>(null);
    const [draggingBoardId, setDraggingBoardId] = React.useState<string | null>(null);
    const [dropFolderId, setDropFolderId] = React.useState<string | "__root__" | null>(null);

    React.useEffect(() => {
      if (!contextMenu) return;
      const onPointerDown = (e: PointerEvent) => {
        if (menuRef.current && !menuRef.current.contains(e.target as Node)) setContextMenu(null);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setContextMenu(null);
      };
      const onScroll = () => setContextMenu(null);
      window.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("keydown", onKey);
      window.addEventListener("scroll", onScroll, true);
      return () => {
        window.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("scroll", onScroll, true);
      };
    }, [contextMenu]);

    React.useEffect(() => {
      if (!floatingBoardId) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !cardDialog && !boardDialog && !pendingDeleteCard) {
          setFloatingBoardId(null);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [floatingBoardId, cardDialog, boardDialog, pendingDeleteCard]);

    const currentFolder = currentFolderId
      ? (store.folders.find((f) => f.folderId === currentFolderId) ?? null)
      : null;
    const floatingBoard = floatingBoardId
      ? (store.dashboards.find((b) => b.dashboardId === floatingBoardId) ?? null)
      : null;
    const resolvedTheme = useResolvedBoardTheme(React, floatingBoard?.theme ?? "system");

    const themeIcon = (mode: DashboardThemeMode) => {
      if (mode === "light") return <icons.Sun size={12} />;
      if (mode === "dark") return <icons.Moon size={12} />;
      return <icons.Monitor size={12} />;
    };

    const updateFloatingBoardStyle = (patch: {
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
    }) => {
      if (!floatingBoard) return;
      void store
        .updateBoard({ dashboardId: floatingBoard.dashboardId, ...patch })
        .catch((err: unknown) =>
          setActionError(err instanceof Error ? err.message : "更新看板样式失败。"),
        );
    };

    const boardsByFolder = React.useMemo(() => {
      const map = new Map<string, DashboardBoard[]>();
      for (const f of store.folders) map.set(f.folderId, []);
      for (const b of store.dashboards) {
        if (b.folderId) {
          const list = map.get(b.folderId);
          if (list) list.push(b);
        }
      }
      return map;
    }, [store.folders, store.dashboards]);

    const visibleFolders = currentFolder ? [] : store.folders;
    const visibleBoards = React.useMemo(() => {
      const pool = currentFolder
        ? (boardsByFolder.get(currentFolder.folderId) ?? [])
        : store.dashboards.filter((b) => b.folderId === null);
      return [...pool].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    }, [currentFolder, boardsByFolder, store.dashboards]);

    const isInitialLoading =
      store.loading && !store.loaded && store.dashboards.length === 0 && store.folders.length === 0;
    const combinedError = actionError ?? store.error;
    const hasAnyItems = visibleFolders.length > 0 || visibleBoards.length > 0;
    const menuPos = contextMenu ? clampMenu(contextMenu.x, contextMenu.y) : null;
    const menuItemCls =
      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-footnote text-foreground transition-colors hover:bg-muted cursor-pointer";

    const isBoardDrag = (e: React.DragEvent<HTMLElement>) =>
      Boolean(draggingBoardId) || e.dataTransfer.types.includes(BOARD_DRAG_MIME);

    const handleDropBoardToFolder = (
      targetFolderId: string | null,
      e: React.DragEvent<HTMLElement>,
    ) => {
      if (!isBoardDrag(e)) return;
      e.preventDefault();
      const boardId = draggingBoardId || e.dataTransfer.getData(BOARD_DRAG_MIME);
      setDraggingBoardId(null);
      setDropFolderId(null);
      if (!boardId) return;
      const board = store.dashboards.find((b) => b.dashboardId === boardId);
      if (!board || board.folderId === targetFolderId) return;
      void store
        .updateBoard({ dashboardId: boardId, folderId: targetFolderId })
        .then(() => {
          if (selectedBoardId === boardId) setSelectedBoardId(null);
        })
        .catch((err: unknown) => {
          setActionError(err instanceof Error ? err.message : "移动 .board 文件失败。");
        });
    };

    return (
      <main
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ kind: "canvas", x: e.clientX, y: e.clientY });
        }}
        className="min-h-0 flex-1 overflow-y-auto px-5 pt-14 pb-10 sm:px-8"
      >
        <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-5">
          {currentFolder && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCurrentFolderId(null);
                  setSelectedBoardId(null);
                }}
                onDragOver={(e) => {
                  if (!isBoardDrag(e)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dropFolderId !== "__root__") setDropFolderId("__root__");
                }}
                onDragLeave={() => {
                  if (dropFolderId === "__root__") setDropFolderId(null);
                }}
                onDrop={(e) => handleDropBoardToFolder(null, e)}
                className={cls(
                  "inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 -ml-1.5 text-footnote text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer",
                  dropFolderId === "__root__" && "bg-muted text-foreground ring-2 ring-ring/60",
                )}
              >
                <icons.ChevronLeft size={14} />
                <span>看板</span>
              </button>
              <span className="text-muted-foreground/50">/</span>
              <span className="truncate text-subheadline font-medium text-foreground">
                {currentFolder.name}
              </span>
            </div>
          )}

          {combinedError && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-footnote text-destructive">
              {combinedError}
            </div>
          )}

          {isInitialLoading ? (
            <div className="py-20 text-center text-footnote text-muted-foreground">正在加载…</div>
          ) : !hasAnyItems ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-20 text-center">
              <span className="mb-1 text-muted-foreground/40">
                <icons.LayoutGrid size={28} />
              </span>
              <div className="text-body font-medium text-foreground">
                {currentFolder ? "空文件夹" : "暂无看板"}
              </div>
              <p className="text-subheadline text-muted-foreground">
                {currentFolder
                  ? "右键新建 .board 文件，或将文件拖入此文件夹。"
                  : "右键新建文件夹或 .board 文件。"}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {visibleFolders.map((folder) => {
                const boards = boardsByFolder.get(folder.folderId) ?? [];
                const kinds: DashboardCardKind[] = [];
                for (const b of boards) for (const c of b.cards) kinds.push(c.kind);
                const isDropTarget = dropFolderId === folder.folderId;
                const menuOpen =
                  contextMenu?.kind === "folder" && contextMenu.folder.folderId === folder.folderId;
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: folder drop target and context menu wrapper
                  <div
                    key={folder.folderId}
                    onDragOver={(e) => {
                      if (!isBoardDrag(e)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dropFolderId !== folder.folderId) setDropFolderId(folder.folderId);
                    }}
                    onDragLeave={() => {
                      if (dropFolderId === folder.folderId) setDropFolderId(null);
                    }}
                    onDrop={(e) => handleDropBoardToFolder(folder.folderId, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ kind: "folder", x: e.clientX, y: e.clientY, folder });
                    }}
                    className={cls(
                      "group/tile relative flex flex-col items-center rounded-2xl px-3 pb-4 pt-4 transition-colors duration-150",
                      isDropTarget
                        ? "bg-muted/70 ring-2 ring-ring/60"
                        : menuOpen
                          ? "bg-muted/45"
                          : "hover:bg-muted/40 focus-within:bg-muted/40",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentFolderId(folder.folderId);
                        setSelectedBoardId(null);
                      }}
                      aria-label={`打开文件夹 ${folder.name}，共 ${boards.length} 个看板`}
                      className="flex w-full flex-col items-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
                    >
                      <CurvedFolderGraphic
                        active={menuOpen || isDropTarget}
                        kinds={kinds}
                        sheetCount={isDropTarget ? Math.max(2, boards.length) : boards.length}
                      />
                      <div className="mt-2.5 w-full space-y-0.5 text-center">
                        <div className="truncate text-body font-medium text-foreground">
                          {folder.name}
                        </div>
                        <div className="text-footnote text-muted-foreground tabular-nums">
                          {boards.length} 个看板
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}

              {visibleBoards.map((board) => {
                const fileName = formatBoardFileName(board.title);
                const selected = selectedBoardId === board.dashboardId;
                const dragging = draggingBoardId === board.dashboardId;
                const menuOpen =
                  contextMenu?.kind === "board" &&
                  contextMenu.board.dashboardId === board.dashboardId;
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: draggable .board tile and context menu wrapper
                  <div
                    key={board.dashboardId}
                    draggable
                    onDragStart={(e) => {
                      setDraggingBoardId(board.dashboardId);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData(BOARD_DRAG_MIME, board.dashboardId);
                      e.dataTransfer.setData("text/plain", board.dashboardId);
                    }}
                    onDragEnd={() => {
                      setDraggingBoardId(null);
                      setDropFolderId(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedBoardId(board.dashboardId);
                      setContextMenu({ kind: "board", x: e.clientX, y: e.clientY, board });
                    }}
                    className={cls(
                      "group/tile relative flex flex-col items-center rounded-2xl px-3 pb-4 pt-4 transition-all duration-150",
                      selected || menuOpen
                        ? "bg-muted/55"
                        : "hover:bg-muted/40 focus-within:bg-muted/40",
                      dragging && "opacity-40 scale-95",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedBoardId(board.dashboardId)}
                      onDoubleClick={() => {
                        setSelectedBoardId(board.dashboardId);
                        setFloatingBoardId(board.dashboardId);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedBoardId(board.dashboardId);
                          setFloatingBoardId(board.dashboardId);
                        }
                      }}
                      title="双击浮窗打开"
                      aria-label={`${fileName}，${board.cardCount} 张卡片，双击浮窗打开`}
                      className="flex w-full flex-col items-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
                    >
                      <BoardFileGraphic cardCount={board.cardCount} selected={selected} />
                      <div className="mt-2.5 w-full space-y-0.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <span className="truncate text-body font-medium text-foreground">
                            {fileName}
                          </span>
                          {board.pinned && (
                            <span className="shrink-0 text-muted-foreground" title="已置顶">
                              <icons.Pin size={11} />
                            </span>
                          )}
                        </div>
                        <div className="text-footnote text-muted-foreground tabular-nums">
                          {board.cardCount} 张卡片
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right-click context menu */}
        {contextMenu && menuPos && (
          <div
            ref={menuRef}
            role="menu"
            style={{ left: menuPos.left, top: menuPos.top }}
            className="coco-glass-popover fixed z-50 w-44 rounded-xl p-1 shadow-lg"
          >
            {contextMenu.kind === "canvas" && (
              <>
                {!currentFolder && (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemCls}
                    onClick={() => {
                      setContextMenu(null);
                      setFolderDialog({ mode: "create" });
                    }}
                  >
                    <icons.FolderPlus size={14} className="text-muted-foreground" />
                    新建文件夹
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    setContextMenu(null);
                    setBoardDialog({
                      mode: "create",
                      defaultFolderId: currentFolder?.folderId ?? null,
                    });
                  }}
                >
                  <icons.Plus size={14} className="text-muted-foreground" />
                  新建 .board 文件
                </button>
                {currentFolder && (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemCls}
                    onClick={() => {
                      setContextMenu(null);
                      setCurrentFolderId(null);
                      setSelectedBoardId(null);
                    }}
                  >
                    <icons.ChevronLeft size={14} className="text-muted-foreground" />
                    返回根目录
                  </button>
                )}
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    setContextMenu(null);
                    setActionError(null);
                    void store.refresh();
                  }}
                >
                  <icons.Refresh size={13} className="text-muted-foreground" />
                  刷新
                </button>
              </>
            )}

            {contextMenu.kind === "folder" && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.folder;
                    setContextMenu(null);
                    setCurrentFolderId(target.folderId);
                    setSelectedBoardId(null);
                  }}
                >
                  <icons.FolderOpen size={14} className="text-muted-foreground" />
                  打开
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.folder;
                    setContextMenu(null);
                    setFolderDialog({ mode: "edit", folder: target });
                  }}
                >
                  <icons.Pencil size={13} className="text-muted-foreground" />
                  重命名…
                </button>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={cls(menuItemCls, "text-destructive hover:bg-destructive/10")}
                  onClick={() => {
                    const target = contextMenu.folder;
                    setContextMenu(null);
                    setPendingDeleteFolder(target);
                  }}
                >
                  <icons.Trash size={13} />
                  删除
                </button>
              </>
            )}

            {contextMenu.kind === "board" && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    setFloatingBoardId(target.dashboardId);
                  }}
                >
                  打开浮窗
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    store.setActiveDashboardId(target.dashboardId);
                  }}
                >
                  设为右侧栏当前看板
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    void store
                      .updateBoard({ dashboardId: target.dashboardId, pinned: !target.pinned })
                      .catch((err: unknown) =>
                        setActionError(err instanceof Error ? err.message : "更新失败。"),
                      );
                  }}
                >
                  <icons.Pin size={12} className="text-muted-foreground" />
                  {contextMenu.board.pinned ? "取消置顶" : "置顶"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    downloadBoardHtml(target);
                  }}
                >
                  <icons.Download size={13} className="text-muted-foreground" />
                  导出网页 (.html)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    setBoardDialog({ mode: "edit", board: target });
                  }}
                >
                  <icons.Pencil size={13} className="text-muted-foreground" />
                  编辑…
                </button>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={cls(menuItemCls, "text-destructive hover:bg-destructive/10")}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    setPendingDeleteBoard(target);
                  }}
                >
                  <icons.Trash size={13} />
                  删除
                </button>
              </>
            )}
          </div>
        )}

        {/* Headerless floating Bento modal */}
        {floatingBoard && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={formatBoardFileName(floatingBoard.title)}
            className="fixed inset-0 z-40 flex items-center justify-center p-4"
          >
            <div
              aria-hidden="true"
              onClick={() => setFloatingBoardId(null)}
              className="fixed inset-0 bg-black/40 backdrop-blur-md"
            />
            <div
              data-board-theme={resolvedTheme}
              style={{
                ...getHigThemeVars(resolvedTheme),
                background: "var(--hig-bg)",
                color: "var(--hig-label)",
                borderColor: "var(--hig-hairline)",
              }}
              className="relative z-10 flex h-[min(84dvh,780px)] w-[min(94vw,1120px)] flex-col overflow-hidden rounded-[26px] border shadow-2xl transition-colors duration-200 motion-reduce:transition-none"
            >
              <div className="pointer-events-none flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-1">
                <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
                  <fieldset
                    aria-label="Bento 布局"
                    style={{ background: "var(--hig-surface-2)" }}
                    className="m-0 inline-flex items-center gap-0.5 rounded-[10px] border-0 p-0.5"
                  >
                    {BENTO_LAYOUTS.map((preset) => {
                      const active = floatingBoard.layout === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          title={BENTO_LAYOUT_META[preset].description}
                          onClick={() => updateFloatingBoardStyle({ layout: preset })}
                          style={
                            active
                              ? {
                                  background: "var(--hig-surface)",
                                  color: "var(--hig-label)",
                                  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08)",
                                }
                              : { color: "var(--hig-label-2)" }
                          }
                          className="inline-flex h-6 items-center rounded-[8px] px-2 text-caption font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--hig-accent)]"
                        >
                          {LAYOUT_SHORT_LABELS[preset]}
                        </button>
                      );
                    })}
                  </fieldset>

                  <fieldset
                    aria-label="明暗外观"
                    style={{ background: "var(--hig-surface-2)" }}
                    className="m-0 inline-flex items-center gap-0.5 rounded-[10px] border-0 p-0.5"
                  >
                    {BOARD_THEMES.map((mode) => {
                      const active = floatingBoard.theme === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={active}
                          aria-label={BOARD_THEME_META[mode].label}
                          title={BOARD_THEME_META[mode].label}
                          onClick={() => updateFloatingBoardStyle({ theme: mode })}
                          style={
                            active
                              ? {
                                  background: "var(--hig-surface)",
                                  color: "var(--hig-label)",
                                  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08)",
                                }
                              : { color: "var(--hig-label-2)" }
                          }
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[8px] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--hig-accent)]"
                        >
                          {themeIcon(mode)}
                        </button>
                      );
                    })}
                  </fieldset>
                </div>

                <div className="pointer-events-auto flex items-center gap-0.5">
                  <button
                    type="button"
                    title="导出独立网页 (.html)"
                    aria-label="导出独立网页"
                    onClick={() => downloadBoardHtml(floatingBoard)}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption font-medium transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--hig-accent)]"
                  >
                    <icons.Download size={13} />
                    <span className="hidden sm:inline">导出网页</span>
                  </button>
                  <button
                    type="button"
                    title="编辑看板"
                    aria-label="编辑看板"
                    onClick={() => setBoardDialog({ mode: "edit", board: floatingBoard })}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--hig-accent)]"
                  >
                    <icons.Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    title="添加卡片"
                    aria-label="添加卡片"
                    onClick={() => setCardDialog({ mode: "create" })}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--hig-accent)]"
                  >
                    <icons.Plus size={15} />
                  </button>
                  <button
                    type="button"
                    title="关闭"
                    aria-label="关闭"
                    onClick={() => setFloatingBoardId(null)}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--hig-accent)]"
                  >
                    <icons.X size={15} />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3">
                {floatingBoard.cards.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
                    <span className="mb-1" style={{ color: "var(--hig-label-3)" }}>
                      <icons.LayoutGrid size={26} />
                    </span>
                    <div className="text-body font-medium" style={{ color: "var(--hig-label)" }}>
                      暂无卡片
                    </div>
                    <p className="text-footnote" style={{ color: "var(--hig-label-2)" }}>
                      点击右上角「+」添加。
                    </p>
                  </div>
                ) : (
                  <div className={BENTO_LAYOUT_META[floatingBoard.layout].canvasGrid}>
                    {floatingBoard.cards.map((card, index) => (
                      <BentoCard
                        key={card.cardId}
                        card={card}
                        index={index}
                        total={floatingBoard.cards.length}
                        mode="canvas"
                        layoutClass={getBentoTileClass(
                          floatingBoard.layout,
                          index,
                          card.size,
                          "canvas",
                        )}
                        draggingCardId={draggingCardId}
                        dropTargetId={dropTargetId}
                        onDragStart={(id, e) => {
                          setDraggingCardId(id);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", id);
                        }}
                        onDragOver={(id, e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dropTargetId !== id) setDropTargetId(id);
                        }}
                        onDrop={(targetId, e) => {
                          e.preventDefault();
                          const sourceId = draggingCardId || e.dataTransfer.getData("text/plain");
                          setDraggingCardId(null);
                          setDropTargetId(null);
                          if (!sourceId || sourceId === targetId) return;
                          const from = floatingBoard.cards.findIndex((c) => c.cardId === sourceId);
                          const to = floatingBoard.cards.findIndex((c) => c.cardId === targetId);
                          if (from === -1 || to === -1) return;
                          const nextOrder = moveArrayItem(floatingBoard.cards, from, to).map(
                            (c) => c.cardId,
                          );
                          void store
                            .reorderCards(floatingBoard.dashboardId, nextOrder)
                            .catch((err: unknown) =>
                              setActionError(err instanceof Error ? err.message : "排序失败。"),
                            );
                        }}
                        onDragEnd={() => {
                          setDraggingCardId(null);
                          setDropTargetId(null);
                        }}
                        onCycleSize={(c) => {
                          void store
                            .updateCard({ cardId: c.cardId, size: cycleCardSize(c.size) })
                            .catch((err: unknown) =>
                              setActionError(err instanceof Error ? err.message : "调整尺寸失败。"),
                            );
                        }}
                        onMove={(idx, delta) => {
                          const nextOrder = moveArrayItem(
                            floatingBoard.cards,
                            idx,
                            idx + delta,
                          ).map((c) => c.cardId);
                          void store
                            .reorderCards(floatingBoard.dashboardId, nextOrder)
                            .catch((err: unknown) =>
                              setActionError(err instanceof Error ? err.message : "排序失败。"),
                            );
                        }}
                        onEdit={(c) => setCardDialog({ mode: "edit", card: c })}
                        onDelete={(c) => setPendingDeleteCard(c)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <FolderDialog
          open={folderDialog !== null}
          mode={folderDialog?.mode ?? "create"}
          initialFolder={folderDialog?.folder}
          onClose={() => setFolderDialog(null)}
          onSave={async (payload) => {
            if (payload.folderId) {
              await store.updateFolder({
                folderId: payload.folderId,
                name: payload.name,
                description: payload.description ?? null,
              });
            } else {
              await store.createFolder({ name: payload.name, description: payload.description });
            }
          }}
        />

        <BoardDialog
          open={boardDialog !== null}
          mode={boardDialog?.mode ?? "create"}
          initialBoard={boardDialog?.board}
          defaultFolderId={boardDialog?.defaultFolderId}
          folders={store.folders}
          onClose={() => setBoardDialog(null)}
          onSave={async (payload) => {
            if (payload.dashboardId) {
              await store.updateBoard({
                dashboardId: payload.dashboardId,
                title: payload.title,
                folderId: payload.folderId,
                description: payload.description ?? null,
                tags: payload.tags,
                layout: payload.layout,
                theme: payload.theme,
              });
            } else {
              const created = await store.createBoard({
                title: payload.title,
                folderId: payload.folderId,
                description: payload.description,
                tags: payload.tags,
                layout: payload.layout,
                theme: payload.theme,
              });
              setSelectedBoardId(created.dashboardId);
              setFloatingBoardId(created.dashboardId);
            }
          }}
        />

        <CardDialog
          open={cardDialog !== null}
          mode={cardDialog?.mode ?? "create"}
          initialCard={cardDialog?.card}
          targetDashboardId={floatingBoard?.dashboardId}
          onClose={() => setCardDialog(null)}
          onSave={async (payload) => {
            if (payload.cardId) {
              await store.updateCard({
                cardId: payload.cardId,
                kind: payload.kind,
                title: payload.title,
                size: payload.size,
                config: payload.config,
              });
            } else {
              await store.createCard({
                dashboardId: payload.dashboardId,
                kind: payload.kind,
                title: payload.title,
                size: payload.size,
                config: payload.config,
              });
            }
          }}
        />

        <ConfirmDialog
          open={pendingDeleteFolder !== null}
          title={`删除文件夹「${pendingDeleteFolder?.name ?? ""}」？`}
          description={`里面的 ${
            pendingDeleteFolder
              ? (boardsByFolder.get(pendingDeleteFolder.folderId)?.length ?? 0)
              : 0
          } 个 .board 文件会移回根目录，不会被删除。`}
          cancelLabel="保留文件夹"
          confirmLabel="删除文件夹"
          onCancel={() => setPendingDeleteFolder(null)}
          onConfirm={() => {
            const target = pendingDeleteFolder;
            setPendingDeleteFolder(null);
            if (!target) return;
            void store
              .deleteFolder(target.folderId)
              .then(() => {
                if (currentFolderId === target.folderId) setCurrentFolderId(null);
              })
              .catch((err: unknown) =>
                setActionError(err instanceof Error ? err.message : "删除失败。"),
              );
          }}
        />

        <ConfirmDialog
          open={pendingDeleteBoard !== null}
          title={`删除「${pendingDeleteBoard ? formatBoardFileName(pendingDeleteBoard.title) : ""}」？`}
          description={`里面的 ${pendingDeleteBoard?.cardCount ?? 0} 张卡片将永久删除，原对话保留不变。`}
          cancelLabel="保留文件"
          confirmLabel="删除文件"
          onCancel={() => setPendingDeleteBoard(null)}
          onConfirm={() => {
            const target = pendingDeleteBoard;
            setPendingDeleteBoard(null);
            if (!target) return;
            void store
              .deleteBoard(target.dashboardId)
              .then(() => {
                if (floatingBoardId === target.dashboardId) setFloatingBoardId(null);
                if (selectedBoardId === target.dashboardId) setSelectedBoardId(null);
              })
              .catch((err: unknown) =>
                setActionError(err instanceof Error ? err.message : "删除失败。"),
              );
          }}
        />

        <ConfirmDialog
          open={pendingDeleteCard !== null}
          title={`删除卡片「${pendingDeleteCard?.title ?? ""}」？`}
          description="该卡片会从此看板中永久移除，原对话内容不受影响。"
          cancelLabel="保留卡片"
          confirmLabel="删除卡片"
          onCancel={() => setPendingDeleteCard(null)}
          onConfirm={() => {
            const target = pendingDeleteCard;
            setPendingDeleteCard(null);
            if (!target) return;
            void store
              .deleteCard(target.cardId)
              .catch((err: unknown) =>
                setActionError(err instanceof Error ? err.message : "删除失败。"),
              );
          }}
        />
      </main>
    );
  };
}
