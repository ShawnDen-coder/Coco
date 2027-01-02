import type {
  DashboardBoard,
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

function messageOf(res: { outcome: string; errorMessage?: string }, fallback: string): string {
  return res.errorMessage?.trim() || fallback;
}

/**
 * Shared client store per plugin host instance so the left-sidebar `看板` folder
 * browser and the right-inspector Bento tab stay instantaneously in sync.
 */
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

  function emit(next: Partial<StoreSnapshot>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async function refresh(): Promise<void> {
    if (inflight) return inflight;
    emit({ loading: true, error: null });
    inflight = (async () => {
      try {
        const res = await host.invokeOperation(OP_STATE, {});
        if (res.outcome !== "confirmed" || !res.data) {
          throw new Error(messageOf(res, "无法加载看板数据。"));
        }
        const { folders, dashboards } = res.data;
        const currentId = state.activeDashboardId;
        const nextActiveId =
          currentId && dashboards.some((b) => b.dashboardId === currentId)
            ? currentId
            : (dashboards.find((b) => b.pinned)?.dashboardId ?? dashboards[0]?.dashboardId ?? null);
        writeActiveId(nextActiveId);
        emit({ folders, dashboards, activeDashboardId: nextActiveId, loaded: true, error: null });
      } catch (err) {
        emit({ error: err instanceof Error ? err.message : "无法加载看板数据。" });
      } finally {
        inflight = null;
        emit({ loading: false });
      }
    })();
    return inflight;
  }

  function ensureLoaded(): void {
    if (!state.loaded && !inflight) void refresh();
  }

  function setActiveDashboardId(id: string | null) {
    writeActiveId(id);
    emit({ activeDashboardId: id });
  }

  async function createFolder(input: { name: string; description?: string }) {
    const res = await host.invokeOperation(OP_CREATE_FOLDER, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "创建文件夹失败。"));
    }
    emit({ folders: [...state.folders, res.data], error: null });
    return res.data;
  }

  async function updateFolder(input: {
    folderId: string;
    name?: string;
    description?: string | null;
  }) {
    const res = await host.invokeOperation(OP_UPDATE_FOLDER, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "更新文件夹失败。"));
    }
    const updated = res.data;
    emit({
      folders: state.folders.map((f) => (f.folderId === updated.folderId ? updated : f)),
      error: null,
    });
    return updated;
  }

  async function deleteFolder(folderId: string) {
    const res = await host.invokeOperation(OP_DELETE_FOLDER, { folderId });
    if (res.outcome !== "confirmed") {
      throw new Error(messageOf(res, "删除文件夹失败。"));
    }
    emit({
      folders: state.folders.filter((f) => f.folderId !== folderId),
      dashboards: state.dashboards.map((b) =>
        b.folderId === folderId ? { ...b, folderId: null } : b,
      ),
      error: null,
    });
  }

  async function createBoard(input: {
    title: string;
    folderId?: string | null;
    description?: string;
    tags?: string[];
    layout?: DashboardLayoutPreset;
    theme?: DashboardThemeMode;
  }) {
    const res = await host.invokeOperation(OP_CREATE_BOARD, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "创建看板失败。"));
    }
    writeActiveId(res.data.dashboardId);
    emit({
      dashboards: [...state.dashboards, res.data],
      activeDashboardId: res.data.dashboardId,
      error: null,
    });
    return res.data;
  }

  async function updateBoard(input: {
    dashboardId: string;
    title?: string;
    folderId?: string | null;
    description?: string | null;
    tags?: string[];
    layout?: DashboardLayoutPreset;
    theme?: DashboardThemeMode;
    pinned?: boolean;
  }) {
    const res = await host.invokeOperation(OP_UPDATE_BOARD, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "更新看板失败。"));
    }
    const updated = res.data;
    emit({
      dashboards: state.dashboards.map((b) =>
        b.dashboardId === updated.dashboardId ? updated : b,
      ),
      error: null,
    });
    return updated;
  }

  async function deleteBoard(dashboardId: string) {
    const res = await host.invokeOperation(OP_DELETE_BOARD, { dashboardId });
    if (res.outcome !== "confirmed") {
      throw new Error(messageOf(res, "删除看板失败。"));
    }
    const dashboards = state.dashboards.filter((b) => b.dashboardId !== dashboardId);
    const activeDashboardId =
      state.activeDashboardId === dashboardId
        ? (dashboards.find((b) => b.pinned)?.dashboardId ?? dashboards[0]?.dashboardId ?? null)
        : state.activeDashboardId;
    writeActiveId(activeDashboardId);
    emit({ dashboards, activeDashboardId, error: null });
  }

  async function createCard(input: {
    dashboardId: string;
    kind: DashboardCardKind;
    title: string;
    size?: DashboardCardSize;
    config?: DashboardCardConfig;
  }) {
    const res = await host.invokeOperation(OP_CREATE_CARD, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "添加卡片失败。"));
    }
    const created = res.data;
    emit({
      dashboards: state.dashboards.map((b) => {
        if (b.dashboardId !== created.dashboardId) return b;
        const cards = [...b.cards, created];
        return { ...b, cards, cardCount: cards.length, updatedAt: created.updatedAt };
      }),
      error: null,
    });
    return created;
  }

  async function updateCard(input: {
    cardId: string;
    title?: string;
    kind?: DashboardCardKind;
    size?: DashboardCardSize;
    config?: DashboardCardConfig;
  }) {
    const res = await host.invokeOperation(OP_UPDATE_CARD, input);
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "更新卡片失败。"));
    }
    const updated = res.data;
    emit({
      dashboards: state.dashboards.map((b) => {
        if (b.dashboardId !== updated.dashboardId) return b;
        const cards = b.cards.map((c) => (c.cardId === updated.cardId ? updated : c));
        return { ...b, cards, updatedAt: updated.updatedAt };
      }),
      error: null,
    });
    return updated;
  }

  async function deleteCard(cardId: string) {
    const res = await host.invokeOperation(OP_DELETE_CARD, { cardId });
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "删除卡片失败。"));
    }
    const { dashboardId } = res.data;
    emit({
      dashboards: state.dashboards.map((b) => {
        if (b.dashboardId !== dashboardId) return b;
        const cards = b.cards.filter((c) => c.cardId !== cardId);
        return { ...b, cards, cardCount: cards.length };
      }),
      error: null,
    });
  }

  async function reorderCards(dashboardId: string, cardIds: string[]): Promise<DashboardCard[]> {
    const res = await host.invokeOperation(OP_REORDER_CARDS, { dashboardId, cardIds });
    if (res.outcome !== "confirmed" || !res.data) {
      throw new Error(messageOf(res, "调整卡片顺序失败。"));
    }
    const ordered = res.data;
    emit({
      dashboards: state.dashboards.map((b) =>
        b.dashboardId === dashboardId ? { ...b, cards: ordered, cardCount: ordered.length } : b,
      ),
      error: null,
    });
    return ordered;
  }

  return {
    subscribe,
    getSnapshot: () => state,
    ensureLoaded,
    refresh,
    setActiveDashboardId,
    createFolder,
    updateFolder,
    deleteFolder,
    createBoard,
    updateBoard,
    deleteBoard,
    createCard,
    updateCard,
    deleteCard,
    reorderCards,
    clearError: () => emit({ error: null }),
  };
}

export type DashboardStoreInstance = ReturnType<typeof createDashboardStore>;

export function useDashboardStore(React: ReactApi, store: DashboardStoreInstance) {
  const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  React.useEffect(() => {
    store.ensureLoaded();
  }, [store]);
  return {
    ...snap,
    refresh: store.refresh,
    setActiveDashboardId: store.setActiveDashboardId,
    createFolder: store.createFolder,
    updateFolder: store.updateFolder,
    deleteFolder: store.deleteFolder,
    createBoard: store.createBoard,
    updateBoard: store.updateBoard,
    deleteBoard: store.deleteBoard,
    createCard: store.createCard,
    updateCard: store.updateCard,
    deleteCard: store.deleteCard,
    reorderCards: store.reorderCards,
    clearError: store.clearError,
  };
}
