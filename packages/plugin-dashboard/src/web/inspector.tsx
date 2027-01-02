import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  BOARD_THEME_META,
  BOARD_THEMES,
  type DashboardCard,
  type DashboardCardKind,
  type DashboardLayoutPreset,
  type DashboardThemeMode,
} from "../contract.js";
import { createBoardGrid } from "./board-view.js";
import { createDashboardDialogs } from "./dialogs.js";
import { downloadBoardHtml } from "./export-html.js";
import { getHigThemeVars, LAYOUT_SHORT_LABELS, useResolvedBoardTheme } from "./hig-theme.js";
import { createDashboardIcons } from "./icons.js";
import { type DashboardStoreInstance, useDashboardStore } from "./store.js";
import type { Host, InspectorCtx, ReactApi } from "./types.js";
import { cls, createDashboardUi, MENU_ITEM_CLS } from "./ui.js";

export function createDashboardInspector(
  React: ReactApi,
  host: Host,
  storeInstance: DashboardStoreInstance,
) {
  const icons = createDashboardIcons(React);
  const BoardGrid = createBoardGrid(React, host, storeInstance);
  const { BoardDialog, CardDialog, ConfirmDialog } = createDashboardDialogs(React);
  const { FloatingMenu, Segmented } = createDashboardUi(React);

  return function DashboardInspector({ ctx }: { ctx: InspectorCtx }) {
    const store = useDashboardStore(React, storeInstance);
    const api = store.actions;

    const [boardDialogOpen, setBoardDialogOpen] = React.useState(false);
    const [cardDialog, setCardDialog] = React.useState<{
      mode: "create" | "edit";
      card?: DashboardCard;
      kind?: DashboardCardKind;
    } | null>(null);
    const [pendingDeleteCard, setPendingDeleteCard] = React.useState<DashboardCard | null>(null);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [menuPos, setMenuPos] = React.useState<{ x: number; y: number } | null>(null);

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
      void api
        .updateBoard({ dashboardId: activeBoard.dashboardId, ...patch })
        .catch((err: unknown) =>
          setActionError(err instanceof Error ? err.message : "更新看板样式失败。"),
        );
    };

    const error = actionError ?? store.error;

    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: context menu wrapper for right Bento panel
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuPos({ x: e.clientX, y: e.clientY });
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
        {error && (
          <div className="mx-3 mt-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-caption text-destructive">
            {error}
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
            <BoardGrid
              board={activeBoard}
              mode="sidebar"
              onEditCard={(card) => setCardDialog({ mode: "edit", card })}
              onDeleteCard={setPendingDeleteCard}
              onRunPrompt={(prompt) => ctx.onSendPrompt(prompt)}
              onError={setActionError}
            />
          )}
        </div>

        {menuPos && (
          <FloatingMenu
            x={menuPos.x}
            y={menuPos.y}
            width={220}
            height={360}
            className="w-56"
            onClose={() => setMenuPos(null)}
          >
            {activeBoard && (
              <>
                <div className="space-y-1.5 px-2 py-1.5">
                  <div className="text-caption font-medium text-muted-foreground">Bento 布局</div>
                  <Segmented
                    label="Bento 布局"
                    value={activeBoard.layout}
                    onChange={(layout) => updateActiveStyle({ layout })}
                    options={BENTO_LAYOUTS.map((p) => ({
                      value: p,
                      content: LAYOUT_SHORT_LABELS[p],
                      title: BENTO_LAYOUT_META[p].description,
                    }))}
                  />
                  <div className="pt-0.5 text-caption font-medium text-muted-foreground">
                    外观主题
                  </div>
                  <Segmented
                    label="外观主题"
                    value={activeBoard.theme}
                    onChange={(theme) => updateActiveStyle({ theme })}
                    options={BOARD_THEMES.map((mode) => ({
                      value: mode,
                      content: mode === "system" ? "系统" : BOARD_THEME_META[mode].label,
                    }))}
                  />
                </div>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM_CLS}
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
                  className={MENU_ITEM_CLS}
                  onClick={() => {
                    setMenuPos(null);
                    downloadBoardHtml(activeBoard);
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
              className={MENU_ITEM_CLS}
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
                className={MENU_ITEM_CLS}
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
                        api.setActiveDashboardId(board.dashboardId);
                      }}
                      className={cls(
                        MENU_ITEM_CLS,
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
          </FloatingMenu>
        )}

        <BoardDialog
          open={boardDialogOpen}
          mode="create"
          folders={store.folders}
          onClose={() => setBoardDialogOpen(false)}
          onSave={async (payload) => {
            await api.createBoard({
              title: payload.title,
              folderId: payload.folderId,
              description: payload.description,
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
            void api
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
