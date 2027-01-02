import {
  BENTO_LAYOUT_META,
  cycleCardSize,
  type DashboardBoard,
  type DashboardCard,
  getBentoTileClass,
  moveArrayItem,
} from "../contract.js";
import { createBentoCardComponent } from "./bento-card.js";
import type { DashboardStoreInstance } from "./store.js";
import type { Host, ReactApi } from "./types.js";

export function createBoardGrid(React: ReactApi, host: Host, store: DashboardStoreInstance) {
  const BentoCard = createBentoCardComponent(React, host);

  return function BoardGrid({
    board,
    mode,
    onEditCard,
    onDeleteCard,
    onRunPrompt,
    onError,
  }: {
    board: DashboardBoard;
    mode: "canvas" | "sidebar";
    onEditCard: (card: DashboardCard) => void;
    onDeleteCard: (card: DashboardCard) => void;
    onRunPrompt?: (prompt: string) => void;
    onError: (message: string) => void;
  }) {
    const [draggingId, setDraggingId] = React.useState<string | null>(null);
    const [dropId, setDropId] = React.useState<string | null>(null);

    const reorder = (from: number, to: number) => {
      if (from === -1 || to === -1 || from === to) return;
      const next = moveArrayItem(board.cards, from, to).map((c) => c.cardId);
      void store
        .reorderCards(board.dashboardId, next)
        .catch((err: unknown) => onError(err instanceof Error ? err.message : "排序失败。"));
    };

    const gridCls =
      mode === "canvas"
        ? BENTO_LAYOUT_META[board.layout].canvasGrid
        : BENTO_LAYOUT_META[board.layout].sidebarGrid;

    return (
      <div className={gridCls}>
        {board.cards.map((card, index) => (
          <BentoCard
            key={card.cardId}
            card={card}
            index={index}
            total={board.cards.length}
            mode={mode}
            layoutClass={getBentoTileClass(board.layout, index, card.size, mode)}
            draggingCardId={draggingId}
            dropTargetId={dropId}
            onDragStart={(id, e) => {
              setDraggingId(id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
            }}
            onDragOver={(id, e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dropId !== id) setDropId(id);
            }}
            onDrop={(targetId, e) => {
              e.preventDefault();
              const sourceId = draggingId || e.dataTransfer.getData("text/plain");
              setDraggingId(null);
              setDropId(null);
              if (!sourceId || sourceId === targetId) return;
              reorder(
                board.cards.findIndex((c) => c.cardId === sourceId),
                board.cards.findIndex((c) => c.cardId === targetId),
              );
            }}
            onDragEnd={() => {
              setDraggingId(null);
              setDropId(null);
            }}
            onCycleSize={(c) => {
              void store
                .updateCard({ cardId: c.cardId, size: cycleCardSize(c.size) })
                .catch((err: unknown) =>
                  onError(err instanceof Error ? err.message : "调整尺寸失败。"),
                );
            }}
            onMove={(idx, delta) => reorder(idx, idx + delta)}
            onEdit={onEditCard}
            onDelete={onDeleteCard}
            onRunPrompt={onRunPrompt}
          />
        ))}
      </div>
    );
  };
}
