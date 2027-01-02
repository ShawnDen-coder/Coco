import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  DashboardBoard,
  DashboardCard,
  DashboardCardConfig,
  DashboardCardKind,
  DashboardCardSize,
  DashboardFolder,
  DashboardLayoutPreset,
  DashboardMetricTone,
  DashboardState,
  DashboardThemeMode,
} from "../contract.js";
import { BENTO_LAYOUTS, BOARD_THEMES, CARD_KINDS, CARD_SIZES, METRIC_TONES } from "../contract.js";

type StoredBoard = Omit<DashboardBoard, "cardCount" | "cards" | "layout" | "theme"> & {
  layout?: DashboardLayoutPreset;
  theme?: DashboardThemeMode;
};

interface PersistedState {
  version: 1;
  folders: DashboardFolder[];
  boards: StoredBoard[];
  cards: DashboardCard[];
}

const pick = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  typeof value === "string" && (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

const byOrder = (
  a: { sortOrder: number; createdAt: string },
  b: { sortOrder: number; createdAt: string },
) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);

const clampStr = (raw: unknown, max: number): string | undefined =>
  typeof raw === "string" ? raw.slice(0, max) : undefined;

const CONFIG_LIMITS: Array<[Exclude<keyof DashboardCardConfig, "tone">, number]> = [
  ["value", 64],
  ["unit", 24],
  ["delta", 48],
  ["caption", 200],
  ["prompt", 4000],
  ["hint", 200],
  ["body", 20000],
  ["code", 40000],
];

export function sanitizeConfig(raw: unknown): DashboardCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: DashboardCardConfig = {};
  for (const [key, limit] of CONFIG_LIMITS) {
    const val = clampStr(obj[key], limit);
    if (val !== undefined) out[key] = val;
  }
  if (typeof obj.tone === "string" && (METRIC_TONES as readonly string[]).includes(obj.tone)) {
    out.tone = obj.tone as DashboardMetricTone;
  }
  return out;
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const item of tags) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, 32);
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    if (out.length >= 12) break;
  }
  return out;
}

export function createDashboardState(stateDir?: string) {
  const file = stateDir ? join(stateDir, "dashboards.v1.json") : undefined;
  let state: PersistedState = { version: 1, folders: [], boards: [], cards: [] };

  if (file && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<PersistedState>;
    if (Array.isArray(saved.folders) && Array.isArray(saved.boards) && Array.isArray(saved.cards)) {
      state = { version: 1, folders: saved.folders, boards: saved.boards, cards: saved.cards };
    }
  }

  function commit(next: PersistedState): void {
    if (file && stateDir) {
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temp, JSON.stringify(next, null, 2), { flag: "wx", mode: 0o600 });
        renameSync(temp, file);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    state = next;
  }

  const assertFolder = (folderId: string | null) => {
    if (folderId !== null && !state.folders.some((f) => f.folderId === folderId)) {
      throw new Error(`看板文件夹不存在：${folderId}`);
    }
  };

  const boardCardsOf = (dashboardId: string) =>
    state.cards
      .filter((c) => c.dashboardId === dashboardId)
      .sort(byOrder)
      .map((c) => ({ ...c, config: { ...c.config } }));

  const toBoardDto = (board: StoredBoard): DashboardBoard => {
    const cards = boardCardsOf(board.dashboardId);
    return {
      ...board,
      layout: pick(BENTO_LAYOUTS, board.layout, "balanced"),
      theme: pick(BOARD_THEMES, board.theme, "system"),
      tags: [...board.tags],
      cardCount: cards.length,
      cards,
    };
  };

  const touchBoard = (boards: StoredBoard[], dashboardId: string, updatedAt: string) =>
    boards.map((b) => (b.dashboardId === dashboardId ? { ...b, updatedAt } : b));

  const nextOrder = (items: Array<{ sortOrder: number }>) =>
    items.reduce((m, item) => Math.max(m, item.sortOrder), -1) + 1;

  function snapshot(): DashboardState {
    return {
      folders: [...state.folders].sort(byOrder).map((f) => ({ ...f })),
      dashboards: [...state.boards].sort(byOrder).map(toBoardDto),
    };
  }

  return {
    snapshot,

    createFolder(input: { name: string; description?: string }): DashboardFolder {
      const name = input.name.trim().slice(0, 60);
      if (!name) throw new Error("文件夹名称不能为空");
      const ts = new Date().toISOString();
      const description = input.description?.trim().slice(0, 200) || undefined;
      const folder: DashboardFolder = {
        folderId: `dfld_${randomUUID()}`,
        name,
        ...(description ? { description } : {}),
        sortOrder: nextOrder(state.folders),
        createdAt: ts,
        updatedAt: ts,
      };
      commit({ ...state, folders: [...state.folders, folder] });
      return { ...folder };
    },

    updateFolder(input: {
      folderId: string;
      name?: string;
      description?: string | null;
    }): DashboardFolder {
      const idx = state.folders.findIndex((f) => f.folderId === input.folderId);
      const existing = state.folders[idx];
      if (!existing) throw new Error(`看板文件夹不存在：${input.folderId}`);
      const name = input.name !== undefined ? input.name.trim().slice(0, 60) : existing.name;
      if (!name) throw new Error("文件夹名称不能为空");
      const description =
        input.description === undefined
          ? existing.description
          : input.description?.trim().slice(0, 200) || undefined;
      const updated: DashboardFolder = { ...existing, name, updatedAt: new Date().toISOString() };
      if (description) updated.description = description;
      else delete updated.description;
      const folders = [...state.folders];
      folders[idx] = updated;
      commit({ ...state, folders });
      return { ...updated };
    },

    deleteFolder(folderId: string): { ok: true; unfiledCount: number } {
      assertFolder(folderId);
      const ts = new Date().toISOString();
      let unfiledCount = 0;
      const boards = state.boards.map((b) => {
        if (b.folderId !== folderId) return b;
        unfiledCount += 1;
        return { ...b, folderId: null, updatedAt: ts };
      });
      commit({ ...state, folders: state.folders.filter((f) => f.folderId !== folderId), boards });
      return { ok: true, unfiledCount };
    },

    createBoard(input: {
      title: string;
      folderId?: string | null;
      description?: string;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
      pinned?: boolean;
    }): DashboardBoard {
      const title = input.title.trim().slice(0, 80);
      if (!title) throw new Error("看板名称不能为空");
      const folderId = input.folderId ?? null;
      assertFolder(folderId);
      const ts = new Date().toISOString();
      const description = input.description?.trim().slice(0, 240) || undefined;
      const board: StoredBoard = {
        dashboardId: `dash_${randomUUID()}`,
        folderId,
        title,
        ...(description ? { description } : {}),
        tags: normalizeTags(input.tags),
        layout: pick(BENTO_LAYOUTS, input.layout, "balanced"),
        theme: pick(BOARD_THEMES, input.theme, "system"),
        sortOrder: nextOrder(state.boards),
        pinned: Boolean(input.pinned),
        createdAt: ts,
        updatedAt: ts,
      };
      commit({ ...state, boards: [...state.boards, board] });
      return toBoardDto(board);
    },

    updateBoard(input: {
      dashboardId: string;
      title?: string;
      folderId?: string | null;
      description?: string | null;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
      pinned?: boolean;
    }): DashboardBoard {
      const idx = state.boards.findIndex((b) => b.dashboardId === input.dashboardId);
      const existing = state.boards[idx];
      if (!existing) throw new Error(`看板不存在：${input.dashboardId}`);
      const title = input.title !== undefined ? input.title.trim().slice(0, 80) : existing.title;
      if (!title) throw new Error("看板名称不能为空");
      const folderId = input.folderId === undefined ? existing.folderId : input.folderId;
      assertFolder(folderId);
      const description =
        input.description === undefined
          ? existing.description
          : input.description?.trim().slice(0, 240) || undefined;
      const updated: StoredBoard = {
        ...existing,
        title,
        folderId,
        tags: input.tags === undefined ? existing.tags : normalizeTags(input.tags),
        layout: pick(BENTO_LAYOUTS, input.layout, pick(BENTO_LAYOUTS, existing.layout, "balanced")),
        theme: pick(BOARD_THEMES, input.theme, pick(BOARD_THEMES, existing.theme, "system")),
        pinned: input.pinned ?? existing.pinned,
        updatedAt: new Date().toISOString(),
      };
      if (description) updated.description = description;
      else delete updated.description;
      const boards = [...state.boards];
      boards[idx] = updated;
      commit({ ...state, boards });
      return toBoardDto(updated);
    },

    deleteBoard(dashboardId: string): { ok: true } {
      if (!state.boards.some((b) => b.dashboardId === dashboardId)) {
        throw new Error(`看板不存在：${dashboardId}`);
      }
      commit({
        ...state,
        boards: state.boards.filter((b) => b.dashboardId !== dashboardId),
        cards: state.cards.filter((c) => c.dashboardId !== dashboardId),
      });
      return { ok: true };
    },

    createCard(input: {
      dashboardId: string;
      kind: DashboardCardKind;
      title: string;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
      sourceSessionId?: string;
      sourceMessageId?: string;
    }): DashboardCard {
      if (!state.boards.some((b) => b.dashboardId === input.dashboardId)) {
        throw new Error(`看板不存在：${input.dashboardId}`);
      }
      const title = input.title.trim().slice(0, 80);
      if (!title) throw new Error("卡片标题不能为空");
      const kind = pick(CARD_KINDS, input.kind, "note");
      const ts = new Date().toISOString();
      const card: DashboardCard = {
        cardId: `dcrd_${randomUUID()}`,
        dashboardId: input.dashboardId,
        kind,
        title,
        size: pick(CARD_SIZES, input.size, kind === "openui" ? "wide" : "sm"),
        sortOrder: nextOrder(state.cards.filter((c) => c.dashboardId === input.dashboardId)),
        config: sanitizeConfig(input.config),
        ...(input.sourceSessionId ? { sourceSessionId: input.sourceSessionId } : {}),
        ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      commit({
        ...state,
        boards: touchBoard(state.boards, input.dashboardId, ts),
        cards: [...state.cards, card],
      });
      return { ...card, config: { ...card.config } };
    },

    updateCard(input: {
      cardId: string;
      title?: string;
      kind?: DashboardCardKind;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
    }): DashboardCard {
      const idx = state.cards.findIndex((c) => c.cardId === input.cardId);
      const existing = state.cards[idx];
      if (!existing) throw new Error(`卡片不存在：${input.cardId}`);
      const title = input.title !== undefined ? input.title.trim().slice(0, 80) : existing.title;
      if (!title) throw new Error("卡片标题不能为空");
      const ts = new Date().toISOString();
      const updated: DashboardCard = {
        ...existing,
        title,
        kind: pick(CARD_KINDS, input.kind, existing.kind),
        size: pick(CARD_SIZES, input.size, existing.size),
        config: input.config === undefined ? existing.config : sanitizeConfig(input.config),
        updatedAt: ts,
      };
      const cards = [...state.cards];
      cards[idx] = updated;
      commit({ ...state, boards: touchBoard(state.boards, existing.dashboardId, ts), cards });
      return { ...updated, config: { ...updated.config } };
    },

    deleteCard(cardId: string): { ok: true; dashboardId: string } {
      const existing = state.cards.find((c) => c.cardId === cardId);
      if (!existing) throw new Error(`卡片不存在：${cardId}`);
      const ts = new Date().toISOString();
      commit({
        ...state,
        boards: touchBoard(state.boards, existing.dashboardId, ts),
        cards: state.cards.filter((c) => c.cardId !== cardId),
      });
      return { ok: true, dashboardId: existing.dashboardId };
    },

    reorderCards(dashboardId: string, cardIds: string[]): DashboardCard[] {
      if (!state.boards.some((b) => b.dashboardId === dashboardId)) {
        throw new Error(`看板不存在：${dashboardId}`);
      }
      const boardCards = state.cards.filter((c) => c.dashboardId === dashboardId).sort(byOrder);
      const validIds = new Set(boardCards.map((c) => c.cardId));
      const order: string[] = [];
      for (const id of cardIds) {
        if (validIds.has(id) && !order.includes(id)) order.push(id);
      }
      for (const c of boardCards) {
        if (!order.includes(c.cardId)) order.push(c.cardId);
      }
      const rank = new Map(order.map((id, i) => [id, i]));
      const ts = new Date().toISOString();
      const cards = state.cards.map((c) =>
        c.dashboardId === dashboardId
          ? { ...c, sortOrder: rank.get(c.cardId) ?? c.sortOrder, updatedAt: ts }
          : c,
      );
      commit({ ...state, boards: touchBoard(state.boards, dashboardId, ts), cards });
      return boardCardsOf(dashboardId);
    },
  };
}
