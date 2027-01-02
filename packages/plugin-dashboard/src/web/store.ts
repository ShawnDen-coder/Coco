import type {
  DashboardBoard,
  DashboardCalls,
  DashboardCard,
  DashboardCardConfig,
  DashboardCardKind,
  DashboardCardSize,
  DashboardFolder,
  DashboardLayoutPreset,
  DashboardThemeMode,
} from "../contract.js";
import {
  OP_CREATE_BOARD,
  OP_CREATE_CARD,
  OP_CREATE_FOLDER,
  OP_DELETE_BOARD,
  OP_DELETE_CARD,
  OP_DELETE_FOLDER,
  OP_REORDER_CARDS,
  OP_STATE,
  OP_UPDATE_BOARD,
  OP_UPDATE_CARD,
  OP_UPDATE_FOLDER,
} from "../contract.js";
import type { Host, ReactApi } from "./types.js";

export interface StoreSnapshot {
  folders: DashboardFolder[];
  dashboards: DashboardBoard[];
  activeDashboardId: string | null;
  loading: boolean;
  error: string | null;
  loaded: boolean;
}

const ACTIVE_ID_KEY = "coco:plugin-dashboard:active-id";

function readActiveId(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(ACTIVE_ID_KEY) : null;
  } catch {
    return null;
  }
}

function writeActiveId(id: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (id) localStorage.setItem(ACTIVE_ID_KEY, id);
    else localStorage.removeItem(ACTIVE_ID_KEY);
  } catch {
    // ignore storage quota errors
  }
}

function pickActiveId(dashboards: DashboardBoard[], currentId: string | null): string | null {
  if (currentId && dashboards.some((b) => b.dashboardId === currentId)) return currentId;
  return dashboards.find((b) => b.pinned)?.dashboardId ?? dashboards[0]?.dashboardId ?? null;
}

export function createDashboardStore(host: Host) {
  let state: StoreSnapshot = {
    folders: [],
    dashboards: [],
    activeDashboardId: readActiveId(),
    loading: false,
    error: null,
    loaded: false,
  };
  let inflight: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const emit = (next: Partial<StoreSnapshot>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  async function call<K extends keyof DashboardCalls>(
    op: K,
    input: DashboardCalls[K]["input"],
    fallback: string,
  ): Promise<DashboardCalls[K]["output"]> {
    const res = await host.invokeOperation(op, input);
    if (res.outcome !== "confirmed" || res.data === undefined) {
      throw new Error(res.errorMessage?.trim() || fallback);
    }
    return res.data;
  }

  const patchBoard = (id: string, fn: (b: DashboardBoard) => DashboardBoard) =>
    state.dashboards.map((b) => (b.dashboardId === id ? fn(b) : b));

  async function refresh(): Promise<void> {
    if (inflight) return inflight;
    emit({ loading: true, error: null });
    inflight = (async () => {
      try {
        const { folders, dashboards } = await call(OP_STATE, {}, "无法加载看板数据。");
        const activeDashboardId = pickActiveId(dashboards, state.activeDashboardId);
        writeActiveId(activeDashboardId);
        emit({ folders, dashboards, activeDashboardId, loaded: true, error: null });
      } catch (err) {
        emit({ error: err instanceof Error ? err.message : "无法加载看板数据。" });
      } finally {
        inflight = null;
        emit({ loading: false });
      }
    })();
    return inflight;
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    ensureLoaded: () => {
      if (!state.loaded && !inflight) void refresh();
    },
    refresh,
    setActiveDashboardId: (id: string | null) => {
      writeActiveId(id);
      emit({ activeDashboardId: id });
    },
    clearError: () => emit({ error: null }),

    async createFolder(input: { name: string; description?: string }) {
      const folder = await call(OP_CREATE_FOLDER, input, "创建文件夹失败。");
      emit({ folders: [...state.folders, folder], error: null });
      return folder;
    },

    async updateFolder(input: { folderId: string; name?: string; description?: string | null }) {
      const updated = await call(OP_UPDATE_FOLDER, input, "更新文件夹失败。");
      emit({
        folders: state.folders.map((f) => (f.folderId === updated.folderId ? updated : f)),
        error: null,
      });
      return updated;
    },

    async deleteFolder(folderId: string) {
      await call(OP_DELETE_FOLDER, { folderId }, "删除文件夹失败。");
      emit({
        folders: state.folders.filter((f) => f.folderId !== folderId),
        dashboards: state.dashboards.map((b) =>
          b.folderId === folderId ? { ...b, folderId: null } : b,
        ),
        error: null,
      });
    },

    async createBoard(input: {
      title: string;
      folderId?: string | null;
      description?: string;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
    }) {
      const board = await call(OP_CREATE_BOARD, input, "创建看板失败。");
      writeActiveId(board.dashboardId);
      emit({
        dashboards: [...state.dashboards, board],
        activeDashboardId: board.dashboardId,
        error: null,
      });
      return board;
    },

    async updateBoard(input: {
      dashboardId: string;
      title?: string;
      folderId?: string | null;
      description?: string | null;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
      pinned?: boolean;
    }) {
      const updated = await call(OP_UPDATE_BOARD, input, "更新看板失败。");
      emit({ dashboards: patchBoard(updated.dashboardId, () => updated), error: null });
      return updated;
    },

    async deleteBoard(dashboardId: string) {
      await call(OP_DELETE_BOARD, { dashboardId }, "删除看板失败。");
      const dashboards = state.dashboards.filter((b) => b.dashboardId !== dashboardId);
      const activeDashboardId =
        state.activeDashboardId === dashboardId
          ? pickActiveId(dashboards, null)
          : state.activeDashboardId;
      writeActiveId(activeDashboardId);
      emit({ dashboards, activeDashboardId, error: null });
    },

    async createCard(input: {
      dashboardId: string;
      kind: DashboardCardKind;
      title: string;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
    }) {
      const created = await call(OP_CREATE_CARD, input, "添加卡片失败。");
      emit({
        dashboards: patchBoard(created.dashboardId, (b) => {
          const cards = [...b.cards, created];
          return { ...b, cards, cardCount: cards.length, updatedAt: created.updatedAt };
        }),
        error: null,
      });
      return created;
    },

    async updateCard(input: {
      cardId: string;
      title?: string;
      kind?: DashboardCardKind;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
    }) {
      const updated = await call(OP_UPDATE_CARD, input, "更新卡片失败。");
      emit({
        dashboards: patchBoard(updated.dashboardId, (b) => ({
          ...b,
          cards: b.cards.map((c) => (c.cardId === updated.cardId ? updated : c)),
          updatedAt: updated.updatedAt,
        })),
        error: null,
      });
      return updated;
    },

    async deleteCard(cardId: string) {
      const { dashboardId } = await call(OP_DELETE_CARD, { cardId }, "删除卡片失败。");
      emit({
        dashboards: patchBoard(dashboardId, (b) => {
          const cards = b.cards.filter((c) => c.cardId !== cardId);
          return { ...b, cards, cardCount: cards.length };
        }),
        error: null,
      });
    },

    async reorderCards(dashboardId: string, cardIds: string[]): Promise<DashboardCard[]> {
      const ordered = await call(OP_REORDER_CARDS, { dashboardId, cardIds }, "调整卡片顺序失败。");
      emit({
        dashboards: patchBoard(dashboardId, (b) => ({
          ...b,
          cards: ordered,
          cardCount: ordered.length,
        })),
        error: null,
      });
      return ordered;
    },
  };
}

export type DashboardStoreInstance = ReturnType<typeof createDashboardStore>;

export function useDashboardStore(React: ReactApi, store: DashboardStoreInstance) {
  const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  React.useEffect(() => {
    store.ensureLoaded();
  }, [store]);
  return { ...snap, actions: store };
}
