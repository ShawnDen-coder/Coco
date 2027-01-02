import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  BOARD_THEME_META,
  BOARD_THEMES,
  cycleCardSize,
  type DashboardCard,
  type DashboardCardKind,
  type DashboardLayoutPreset,
  type DashboardThemeMode,
  getBentoTileClass,
  moveArrayItem,
} from "../contract.js";
import { createBentoCardComponent } from "./bento-card.js";
import { createDashboardDialogs } from "./dialogs.js";
import { downloadBoardHtml } from "./export-html.js";
import { getHigThemeVars, LAYOUT_SHORT_LABELS, useResolvedBoardTheme } from "./hig-theme.js";
import { createDashboardIcons } from "./icons.js";
import { type DashboardStoreInstance, useDashboardStore } from "./store.js";
import type { Host, InspectorCtx, ReactApi } from "./types.js";

function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

export function createDashboardInspector(
  React: ReactApi,
  host: Host,
  storeInstance: DashboardStoreInstance,
) {
  const icons = createDashboardIcons(React);
  const BentoCard = createBentoCardComponent(React, host);
  const { BoardDialog, CardDialog, ConfirmDialog } = createDashboardDialogs(React);

  return function DashboardInspector({ ctx }: { ctx: InspectorCtx }) {
    const store = useDashboardStore(React, storeInstance);
    const [boardDialogOpen, setBoardDialogOpen] = React.useState(false);
    const [cardDialog, setCardDialog] = React.useState<{
      mode: "create" | "edit";
      card?: DashboardCard;
      kind?: DashboardCardKind;
    } | null>(null);
    const [pendingDeleteCard, setPendingDeleteCard] = React.useState<DashboardCard | null>(null);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [draggingCardId, setDraggingCardId] = React.useState<string | null>(null);
    const [dropTargetId, setDropTargetId] = React.useState<string | null>(null);
    const [menuPos, setMenuPos] = React.useState<{ x: number; y: number } | null>(null);
    const menuRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      if (!menuPos) return;
      const onDown = (e: PointerEvent) => {
        if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuPos(null);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setMenuPos(null);
      };
      window.addEventListener("pointerdown", onDown);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("keydown", onKey);
      };
    }, [menuPos]);

    const activeBoard =
      (store.activeDashboardId
        ? store.dashboards.find((b) => b.dashboardId === store.activeDashboardId)
        : undefined) ?? store.dashboards[0];
    const resolvedTheme = useResolvedBoardTheme(React, activeBoard?.theme ?? "system");

    const updateActiveStyle = (patch: {
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
    }) => {
      if (!activeBoard) return;
      void store
        .updateBoard({ dashboardId: activeBoard.dashboardId, ...patch })
        .catch((err: unknown) =>
          setActionError(err instanceof Error ? err.message : "更新看板样式失败。"),
        );
    };

    const displayError = actionError ?? store.error;
    const menuItemCls =
      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-footnote text-foreground transition-colors hover:bg-muted cursor-pointer";

    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: context menu wrapper for right Bento panel
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          const left =
            typeof window === "undefined"
              ? e.clientX
              : Math.max(8, Math.min(e.clientX, window.innerWidth - 224));
          const top =
            typeof window === "undefined"
              ? e.clientY
              : Math.max(8, Math.min(e.clientY, window.innerHeight - 360));
          setMenuPos({ x: left, y: top });
        }}
        data-board-theme={activeBoard ? resolvedTheme : undefined}
        style={
          activeBoard
            ? {
                ...getHigThemeVars(resolvedTheme),
                background: "var(--hig-bg)",
                color: "var(--hig-label)",
              }
            : undefined
        }
        className="flex h-full flex-col overflow-hidden transition-colors duration-200 motion-reduce:transition-none"
      >
        {displayError && (
          <div className="mx-3 mt-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-caption text-destructive">
            {displayError}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!activeBoard ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
              <span className="mb-1 text-muted-foreground/45">
                <icons.LayoutGrid size={24} />
              </span>
              <div className="text-subheadline font-medium text-foreground">暂无看板</div>
              <p className="text-caption text-muted-foreground">右键新建 .board 文件。</p>
            </div>
          ) : activeBoard.cards.length === 0 ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { kind: "metric", label: "KPI 指标", icon: icons.Activity },
                    { kind: "prompt", label: "快捷指令", icon: icons.Terminal },
                    { kind: "note", label: "笔记摘要", icon: icons.FileText },
                    { kind: "openui", label: "OpenUI", icon: icons.Sparkles },
                  ] as const
                ).map((tpl) => {
                  const Icon = tpl.icon;
                  return (
                    <button
                      key={tpl.kind}
                      type="button"
                      onClick={() => setCardDialog({ mode: "create", kind: tpl.kind })}
                      className="flex flex-col items-center gap-1.5 rounded-xl border border-border/60 bg-muted/20 px-2 py-3.5 text-caption text-foreground/90 transition-colors hover:border-border hover:bg-muted/45 cursor-pointer"
                    >
                      <Icon size={15} className="text-muted-foreground" />
                      <span>{tpl.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-center text-caption text-muted-foreground">
                也可右键切换或新建看板。
              </p>
            </div>
          ) : (
            <div className={BENTO_LAYOUT_META[activeBoard.layout].sidebarGrid}>
              {activeBoard.cards.map((card, index) => (
                <BentoCard
                  key={card.cardId}
                  card={card}
                  index={index}
                  total={activeBoard.cards.length}
                  mode="sidebar"
                  layoutClass={getBentoTileClass(activeBoard.layout, index, card.size, "sidebar")}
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
                    const from = activeBoard.cards.findIndex((c) => c.cardId === sourceId);
                    const to = activeBoard.cards.findIndex((c) => c.cardId === targetId);
                    if (from === -1 || to === -1) return;
                    const nextOrder = moveArrayItem(activeBoard.cards, from, to).map(
                      (c) => c.cardId,
                    );
                    void store
                      .reorderCards(activeBoard.dashboardId, nextOrder)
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
                    const nextOrder = moveArrayItem(activeBoard.cards, idx, idx + delta).map(
                      (c) => c.cardId,
                    );
                    void store
                      .reorderCards(activeBoard.dashboardId, nextOrder)
                      .catch((err: unknown) =>
                        setActionError(err instanceof Error ? err.message : "排序失败。"),
                      );
                  }}
                  onEdit={(c) => setCardDialog({ mode: "edit", card: c })}
                  onDelete={(c) => setPendingDeleteCard(c)}
                  onRunPrompt={(prompt) => ctx.onSendPrompt(prompt)}
                />
              ))}
            </div>
          )}
        </div>

        {menuPos && (
          <div
            ref={menuRef}
            role="menu"
            style={{ left: menuPos.x, top: menuPos.y }}
            className="coco-glass-popover fixed z-50 w-52 rounded-xl p-1 shadow-lg"
          >
            {activeBoard && (
              <>
                <div className="space-y-1 px-2 py-1.5">
                  <div className="text-caption font-medium text-muted-foreground">Bento 布局</div>
                  <div className="grid grid-cols-5 gap-0.5 rounded-lg bg-muted/60 p-0.5">
                    {BENTO_LAYOUTS.map((preset) => {
                      const active = activeBoard.layout === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          title={BENTO_LAYOUT_META[preset].description}
                          onClick={() => updateActiveStyle({ layout: preset })}
                          className={cls(
                            "rounded-md py-1 text-caption transition-colors cursor-pointer",
                            active
                              ? "bg-background font-medium text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {LAYOUT_SHORT_LABELS[preset]}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-1 px-2 pb-1.5">
                  <div className="text-caption font-medium text-muted-foreground">外观主题</div>
                  <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-muted/60 p-0.5">
                    {BOARD_THEMES.map((mode) => {
                      const active = activeBoard.theme === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateActiveStyle({ theme: mode })}
                          className={cls(
                            "rounded-md py-1 text-caption transition-colors cursor-pointer",
                            active
                              ? "bg-background font-medium text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {BOARD_THEME_META[mode].label === "跟随系统"
                            ? "系统"
                            : BOARD_THEME_META[mode].label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    setMenuPos(null);
                    setCardDialog({ mode: "create" });
                  }}
                >
                  <icons.Plus size={13} className="text-muted-foreground" />
                  添加卡片
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemCls}
                  onClick={() => {
                    const target = activeBoard;
                    setMenuPos(null);
                    downloadBoardHtml(target);
                  }}
                >
                  <icons.Download size={13} className="text-muted-foreground" />
                  导出网页 (.html)
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              className={menuItemCls}
              onClick={() => {
                setMenuPos(null);
                setBoardDialogOpen(true);
              }}
            >
              <icons.LayoutGrid size={13} className="text-muted-foreground" />
              新建 .board 文件
            </button>
            {ctx.onSelectView && (
              <button
                type="button"
                role="menuitem"
                className={menuItemCls}
                onClick={() => {
                  setMenuPos(null);
                  ctx.onSelectView?.("dashboard");
                }}
              >
                <icons.FolderOpen size={13} className="text-muted-foreground" />
                打开文件夹视图
              </button>
            )}
            {store.dashboards.length > 1 && (
              <>
                <div className="my-1 border-t border-border/70" />
                <div className="max-h-40 overflow-y-auto">
                  {store.dashboards.map((board) => (
                    <button
                      key={board.dashboardId}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuPos(null);
                        store.setActiveDashboardId(board.dashboardId);
                      }}
                      className={cls(
                        menuItemCls,
                        "justify-between",
                        activeBoard?.dashboardId === board.dashboardId && "bg-muted/70 font-medium",
                      )}
                    >
                      <span className="truncate">{board.title}</span>
                      <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                        {board.cardCount}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <BoardDialog
          open={boardDialogOpen}
          mode="create"
          folders={store.folders}
          onClose={() => setBoardDialogOpen(false)}
          onSave={async (payload) => {
            await store.createBoard({
              title: payload.title,
              folderId: payload.folderId,
              description: payload.description,
              tags: payload.tags,
              layout: payload.layout,
              theme: payload.theme,
            });
          }}
        />

        <CardDialog
          open={cardDialog !== null}
          mode={cardDialog?.mode ?? "create"}
          initialCard={cardDialog?.card}
          initialKind={cardDialog?.kind}
          targetDashboardId={activeBoard?.dashboardId}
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
      </div>
    );
  };
}
