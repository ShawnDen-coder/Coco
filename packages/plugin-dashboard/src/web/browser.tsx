import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  BOARD_THEME_META,
  BOARD_THEMES,
  type DashboardBoard,
  type DashboardCard,
  type DashboardCardKind,
  type DashboardFolder,
  type DashboardLayoutPreset,
  type DashboardThemeMode,
  formatBoardFileName,
} from "../contract.js";
import { createBoardGrid } from "./board-view.js";
import { createDashboardDialogs } from "./dialogs.js";
import { downloadBoardHtml } from "./export-html.js";
import { createFolderGlyphs } from "./folder-glyph.js";
import { getHigThemeVars, LAYOUT_SHORT_LABELS, useResolvedBoardTheme } from "./hig-theme.js";
import { createDashboardIcons } from "./icons.js";
import { type DashboardStoreInstance, useDashboardStore } from "./store.js";
import type { Host, ReactApi } from "./types.js";
import { cls, createDashboardUi, MENU_ITEM_CLS } from "./ui.js";

const BOARD_DRAG_MIME = "application/x-coco-board";

type ContextMenuState =
  | { kind: "canvas"; x: number; y: number }
  | { kind: "folder"; x: number; y: number; folder: DashboardFolder }
  | { kind: "board"; x: number; y: number; board: DashboardBoard }
  | null;

type DeleteTarget =
  | { kind: "folder"; item: DashboardFolder }
  | { kind: "board"; item: DashboardBoard }
  | { kind: "card"; item: DashboardCard }
  | null;

export function createDashboardBrowser(
  React: ReactApi,
  host: Host,
  storeInstance: DashboardStoreInstance,
) {
  const icons = createDashboardIcons(React);
  const { CurvedFolderGraphic, BoardFileGraphic } = createFolderGlyphs(React);
  const BoardGrid = createBoardGrid(React, host, storeInstance);
  const { FolderDialog, BoardDialog, CardDialog, ConfirmDialog } = createDashboardDialogs(React);
  const { FloatingMenu, Segmented } = createDashboardUi(React);

  return function DashboardBrowser() {
    const store = useDashboardStore(React, storeInstance);
    const api = store.actions;

    const [currentFolderId, setCurrentFolderId] = React.useState<string | null>(null);
    const [selectedBoardId, setSelectedBoardId] = React.useState<string | null>(null);
    const [floatingBoardId, setFloatingBoardId] = React.useState<string | null>(null);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [contextMenu, setContextMenu] = React.useState<ContextMenuState>(null);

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
    const [pendingDelete, setPendingDelete] = React.useState<DeleteTarget>(null);

    const [draggingBoardId, setDraggingBoardId] = React.useState<string | null>(null);
    const [dropFolderId, setDropFolderId] = React.useState<string | "__root__" | null>(null);

    const reportError = (err: unknown, fallback = "操作失败。") =>
      setActionError(err instanceof Error ? err.message : fallback);

    const currentFolder = currentFolderId
      ? (store.folders.find((f) => f.folderId === currentFolderId) ?? null)
      : null;
    const floatingBoard = floatingBoardId
      ? (store.dashboards.find((b) => b.dashboardId === floatingBoardId) ?? null)
      : null;
    const resolvedTheme = useResolvedBoardTheme(React, floatingBoard?.theme ?? "system");

    React.useEffect(() => {
      if (!floatingBoardId) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !cardDialog && !boardDialog && !pendingDelete) {
          setFloatingBoardId(null);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [floatingBoardId, cardDialog, boardDialog, pendingDelete]);

    const boardsByFolder = React.useMemo(() => {
      const map = new Map<string, DashboardBoard[]>();
      for (const f of store.folders) map.set(f.folderId, []);
      for (const b of store.dashboards) {
        if (b.folderId) map.get(b.folderId)?.push(b);
      }
      return map;
    }, [store.folders, store.dashboards]);

    const visibleFolders = currentFolder ? [] : store.folders;
    const visibleBoards = React.useMemo(() => {
      const pool = currentFolder
        ? (boardsByFolder.get(currentFolder.folderId) ?? [])
        : store.dashboards.filter((b) => b.folderId === null);
      return [...pool].sort((a, b) =>
        a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt.localeCompare(a.updatedAt),
      );
    }, [currentFolder, boardsByFolder, store.dashboards]);

    const isBoardDrag = (e: React.DragEvent<HTMLElement>) =>
      Boolean(draggingBoardId) || e.dataTransfer.types.includes(BOARD_DRAG_MIME);

    const dropBoardToFolder = (targetFolderId: string | null, e: React.DragEvent<HTMLElement>) => {
      if (!isBoardDrag(e)) return;
      e.preventDefault();
      const boardId = draggingBoardId || e.dataTransfer.getData(BOARD_DRAG_MIME);
      setDraggingBoardId(null);
      setDropFolderId(null);
      const board = store.dashboards.find((b) => b.dashboardId === boardId);
      if (!board || board.folderId === targetFolderId) return;
      void api
        .updateBoard({ dashboardId: boardId, folderId: targetFolderId })
        .then(() => {
          if (selectedBoardId === boardId) setSelectedBoardId(null);
        })
        .catch((err) => reportError(err, "移动 .board 文件失败。"));
    };

    const updateFloatingStyle = (patch: {
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
    }) => {
      if (!floatingBoard) return;
      void api
        .updateBoard({ dashboardId: floatingBoard.dashboardId, ...patch })
        .catch((err) => reportError(err, "更新看板样式失败。"));
    };

    const themeIcon = (mode: DashboardThemeMode) =>
      mode === "light" ? (
        <icons.Sun size={12} />
      ) : mode === "dark" ? (
        <icons.Moon size={12} />
      ) : (
        <icons.Monitor size={12} />
      );

    const isLoading =
      store.loading && !store.loaded && store.dashboards.length === 0 && store.folders.length === 0;
    const error = actionError ?? store.error;
    const hasItems = visibleFolders.length > 0 || visibleBoards.length > 0;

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
                onDrop={(e) => dropBoardToFolder(null, e)}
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

          {error && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-footnote text-destructive">
              {error}
            </div>
          )}

          {isLoading ? (
            <div className="py-20 text-center text-footnote text-muted-foreground">正在加载…</div>
          ) : !hasItems ? (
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
                const kinds: DashboardCardKind[] = boards.flatMap((b) =>
                  b.cards.map((c) => c.kind),
                );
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
                    onDrop={(e) => dropBoardToFolder(folder.folderId, e)}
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
                const menuOpen =
                  contextMenu?.kind === "board" &&
                  contextMenu.board.dashboardId === board.dashboardId;
                const openBoard = () => {
                  setSelectedBoardId(board.dashboardId);
                  setFloatingBoardId(board.dashboardId);
                };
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
                      draggingBoardId === board.dashboardId && "opacity-40 scale-95",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedBoardId(board.dashboardId)}
                      onDoubleClick={openBoard}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openBoard();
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

        {contextMenu && (
          <FloatingMenu
            x={contextMenu.x}
            y={contextMenu.y}
            width={176}
            height={268}
            className="w-44"
            onClose={() => setContextMenu(null)}
          >
            {contextMenu.kind === "canvas" && (
              <>
                {!currentFolder && (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLS}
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
                  className={MENU_ITEM_CLS}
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
                    className={MENU_ITEM_CLS}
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
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    setContextMenu(null);
                    setActionError(null);
                    void api.refresh();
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
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const folder = contextMenu.folder;
                    setContextMenu(null);
                    setCurrentFolderId(folder.folderId);
                    setSelectedBoardId(null);
                  }}
                >
                  <icons.FolderOpen size={14} className="text-muted-foreground" />
                  打开
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const folder = contextMenu.folder;
                    setContextMenu(null);
                    setFolderDialog({ mode: "edit", folder });
                  }}
                >
                  <icons.Pencil size={13} className="text-muted-foreground" />
                  重命名…
                </button>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={cls(MENU_ITEM_CLS, "text-destructive hover:bg-destructive/10")}
                  onClick={() => {
                    const item = contextMenu.folder;
                    setContextMenu(null);
                    setPendingDelete({ kind: "folder", item });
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
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const id = contextMenu.board.dashboardId;
                    setContextMenu(null);
                    setFloatingBoardId(id);
                  }}
                >
                  打开浮窗
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const id = contextMenu.board.dashboardId;
                    setContextMenu(null);
                    api.setActiveDashboardId(id);
                  }}
                >
                  设为右侧栏当前看板
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const target = contextMenu.board;
                    setContextMenu(null);
                    void api
                      .updateBoard({ dashboardId: target.dashboardId, pinned: !target.pinned })
                      .catch((err) => reportError(err, "更新失败。"));
                  }}
                >
                  <icons.Pin size={12} className="text-muted-foreground" />
                  {contextMenu.board.pinned ? "取消置顶" : "置顶"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM_CLS}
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
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    const board = contextMenu.board;
                    setContextMenu(null);
                    setBoardDialog({ mode: "edit", board });
                  }}
                >
                  <icons.Pencil size={13} className="text-muted-foreground" />
                  编辑…
                </button>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={cls(MENU_ITEM_CLS, "text-destructive hover:bg-destructive/10")}
                  onClick={() => {
                    const item = contextMenu.board;
                    setContextMenu(null);
                    setPendingDelete({ kind: "board", item });
                  }}
                >
                  <icons.Trash size={13} />
                  删除
                </button>
              </>
            )}
          </FloatingMenu>
        )}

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
                  <Segmented
                    label="Bento 布局"
                    surface="hig"
                    value={floatingBoard.layout}
                    onChange={(layout) => updateFloatingStyle({ layout })}
                    options={BENTO_LAYOUTS.map((p) => ({
                      value: p,
                      content: LAYOUT_SHORT_LABELS[p],
                      title: BENTO_LAYOUT_META[p].description,
                    }))}
                  />
                  <Segmented
                    label="明暗外观"
                    surface="hig"
                    value={floatingBoard.theme}
                    onChange={(theme) => updateFloatingStyle({ theme })}
                    options={BOARD_THEMES.map((mode) => ({
                      value: mode,
                      content: themeIcon(mode),
                      title: BOARD_THEME_META[mode].label,
                      ariaLabel: BOARD_THEME_META[mode].label,
                    }))}
                  />
                </div>

                <div className="pointer-events-auto flex items-center gap-0.5">
                  <button
                    type="button"
                    title="导出独立网页 (.html)"
                    aria-label="导出独立网页"
                    onClick={() => downloadBoardHtml(floatingBoard)}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption font-medium transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer"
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
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer"
                  >
                    <icons.Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    title="添加卡片"
                    aria-label="添加卡片"
                    onClick={() => setCardDialog({ mode: "create" })}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer"
                  >
                    <icons.Plus size={15} />
                  </button>
                  <button
                    type="button"
                    title="关闭"
                    aria-label="关闭"
                    onClick={() => setFloatingBoardId(null)}
                    style={{ color: "var(--hig-label-2)" }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--hig-surface-2)] hover:text-[var(--hig-label)] cursor-pointer"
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
                  <BoardGrid
                    board={floatingBoard}
                    mode="canvas"
                    onEditCard={(card) => setCardDialog({ mode: "edit", card })}
                    onDeleteCard={(item) => setPendingDelete({ kind: "card", item })}
                    onError={setActionError}
                  />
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
              await api.updateFolder({ folderId: payload.folderId, name: payload.name });
            } else {
              await api.createFolder({ name: payload.name });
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
              await api.updateBoard({
                dashboardId: payload.dashboardId,
                title: payload.title,
                folderId: payload.folderId,
                description: payload.description ?? null,
                layout: payload.layout,
                theme: payload.theme,
              });
            } else {
              const created = await api.createBoard({
                title: payload.title,
                folderId: payload.folderId,
                description: payload.description,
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
              await api.updateCard({
                cardId: payload.cardId,
                kind: payload.kind,
                title: payload.title,
                size: payload.size,
                config: payload.config,
              });
            } else {
              await api.createCard(payload);
            }
          }}
        />

        <ConfirmDialog
          open={pendingDelete !== null}
          title={
            pendingDelete?.kind === "folder"
              ? `删除文件夹「${pendingDelete.item.name}」？`
              : pendingDelete?.kind === "board"
                ? `删除「${formatBoardFileName(pendingDelete.item.title)}」？`
                : `删除卡片「${pendingDelete?.item.title ?? ""}」？`
          }
          description={
            pendingDelete?.kind === "folder"
              ? `里面的 ${boardsByFolder.get(pendingDelete.item.folderId)?.length ?? 0} 个 .board 文件会移回根目录，不会被删除。`
              : pendingDelete?.kind === "board"
                ? `里面的 ${pendingDelete.item.cardCount} 张卡片将永久删除，原对话保留不变。`
                : "该卡片会从此看板中永久移除，原对话内容不受影响。"
          }
          cancelLabel={
            pendingDelete?.kind === "folder"
              ? "保留文件夹"
              : pendingDelete?.kind === "board"
                ? "保留文件"
                : "保留卡片"
          }
          confirmLabel={
            pendingDelete?.kind === "folder"
              ? "删除文件夹"
              : pendingDelete?.kind === "board"
                ? "删除文件"
                : "删除卡片"
          }
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            const target = pendingDelete;
            setPendingDelete(null);
            if (!target) return;
            if (target.kind === "folder") {
              void api
                .deleteFolder(target.item.folderId)
                .then(() => {
                  if (currentFolderId === target.item.folderId) setCurrentFolderId(null);
                })
                .catch((err) => reportError(err, "删除失败。"));
            } else if (target.kind === "board") {
              void api
                .deleteBoard(target.item.dashboardId)
                .then(() => {
                  if (floatingBoardId === target.item.dashboardId) setFloatingBoardId(null);
                  if (selectedBoardId === target.item.dashboardId) setSelectedBoardId(null);
                })
                .catch((err) => reportError(err, "删除失败。"));
            } else {
              void api
                .deleteCard(target.item.cardId)
                .catch((err) => reportError(err, "删除失败。"));
            }
          }}
        />
      </main>
    );
  };
}
