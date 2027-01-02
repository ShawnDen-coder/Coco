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

function nowIso(): string {
  return new Date().toISOString();
}

function isKind(value: unknown): value is DashboardCardKind {
  return typeof value === "string" && (CARD_KINDS as readonly string[]).includes(value);
}

function isSize(value: unknown): value is DashboardCardSize {
  return typeof value === "string" && (CARD_SIZES as readonly string[]).includes(value);
}

function isTone(value: unknown): value is DashboardMetricTone {
  return typeof value === "string" && (METRIC_TONES as readonly string[]).includes(value);
}

function isLayout(value: unknown): value is DashboardLayoutPreset {
  return typeof value === "string" && (BENTO_LAYOUTS as readonly string[]).includes(value);
}

function isTheme(value: unknown): value is DashboardThemeMode {
  return typeof value === "string" && (BOARD_THEMES as readonly string[]).includes(value);
}

export function sanitizeConfig(raw: unknown): DashboardCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: DashboardCardConfig = {};
  if (typeof obj.value === "string") out.value = obj.value.slice(0, 64);
  if (typeof obj.unit === "string") out.unit = obj.unit.slice(0, 24);
  if (typeof obj.delta === "string") out.delta = obj.delta.slice(0, 48);
  if (typeof obj.caption === "string") out.caption = obj.caption.slice(0, 200);
  if (isTone(obj.tone)) out.tone = obj.tone;
  if (typeof obj.prompt === "string") out.prompt = obj.prompt.slice(0, 4000);
  if (typeof obj.hint === "string") out.hint = obj.hint.slice(0, 200);
  if (typeof obj.body === "string") out.body = obj.body.slice(0, 20000);
  if (typeof obj.code === "string") out.code = obj.code.slice(0, 40000);
  return out;
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of tags) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, 32);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 12) break;
  }
  return out;
}

function emptyState(): PersistedState {
  return { version: 1, folders: [], boards: [], cards: [] };
}

/**
 * Atomic JSON state store scoped inside the plugin's writable `stateDir`.
 * Mirrors `plugin-planner/src/server/overlay-state.ts` (temp file + rename).
 */
export function createDashboardState(stateDir?: string) {
  const file = stateDir ? join(stateDir, "dashboards.v1.json") : undefined;
  let state: PersistedState = emptyState();

  if (file && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<PersistedState>;
    if (
      saved &&
      Array.isArray(saved.folders) &&
      Array.isArray(saved.boards) &&
      Array.isArray(saved.cards)
    ) {
      state = {
        version: 1,
        folders: saved.folders,
        boards: saved.boards,
        cards: saved.cards,
      };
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

  function toBoardDto(board: StoredBoard, allCards: DashboardCard[]): DashboardBoard {
    const cards = allCards
      .filter((c) => c.dashboardId === board.dashboardId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .map((c) => ({ ...c, config: { ...c.config } }));
    return {
      ...board,
      layout: isLayout(board.layout) ? board.layout : "balanced",
      theme: isTheme(board.theme) ? board.theme : "system",
      tags: [...board.tags],
      cardCount: cards.length,
      cards,
    };
  }

  function snapshot(): DashboardState {
    const folders = [...state.folders]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .map((f) => ({ ...f }));
    const dashboards = [...state.boards]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .map((b) => toBoardDto(b, state.cards));
    return { folders, dashboards };
  }

  return {
    snapshot,

    createFolder(input: { name: string; description?: string }): DashboardFolder {
      const name = input.name.trim().slice(0, 60);
      if (!name) throw new Error("文件夹名称不能为空");
      const ts = nowIso();
      const maxOrder = state.folders.reduce((m, f) => Math.max(m, f.sortOrder), -1);
      const description = input.description?.trim().slice(0, 200) || undefined;
      const folder: DashboardFolder = {
        folderId: `dfld_${randomUUID()}`,
        name,
        ...(description ? { description } : {}),
        sortOrder: maxOrder + 1,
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
      const existing = idx === -1 ? undefined : state.folders[idx];
      if (!existing) throw new Error(`看板文件夹不存在：${input.folderId}`);
      const nextName = input.name !== undefined ? input.name.trim().slice(0, 60) : existing.name;
      if (!nextName) throw new Error("文件夹名称不能为空");
      const nextDesc =
        input.description === undefined
          ? existing.description
          : input.description?.trim().slice(0, 200) || undefined;
      const updated: DashboardFolder = {
        ...existing,
        name: nextName,
        ...(nextDesc ? { description: nextDesc } : { description: undefined }),
        updatedAt: nowIso(),
      };
      if (!nextDesc) delete updated.description;
      const folders = [...state.folders];
      folders[idx] = updated;
      commit({ ...state, folders });
      return { ...updated };
    },

    deleteFolder(folderId: string): { ok: true; unfiledCount: number } {
      const exists = state.folders.some((f) => f.folderId === folderId);
      if (!exists) throw new Error(`看板文件夹不存在：${folderId}`);
      const ts = nowIso();
      let unfiledCount = 0;
      const boards = state.boards.map((b) => {
        if (b.folderId !== folderId) return b;
        unfiledCount += 1;
        return { ...b, folderId: null, updatedAt: ts };
      });
      const folders = state.folders.filter((f) => f.folderId !== folderId);
      commit({ ...state, folders, boards });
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
      if (folderId !== null && !state.folders.some((f) => f.folderId === folderId)) {
        throw new Error(`看板文件夹不存在：${folderId}`);
      }
      const ts = nowIso();
      const maxOrder = state.boards.reduce((m, b) => Math.max(m, b.sortOrder), -1);
      const description = input.description?.trim().slice(0, 240) || undefined;
      const board: StoredBoard = {
        dashboardId: `dash_${randomUUID()}`,
        folderId,
        title,
        ...(description ? { description } : {}),
        tags: normalizeTags(input.tags),
        layout: isLayout(input.layout) ? input.layout : "balanced",
        theme: isTheme(input.theme) ? input.theme : "system",
        sortOrder: maxOrder + 1,
        pinned: Boolean(input.pinned),
        createdAt: ts,
        updatedAt: ts,
      };
      commit({ ...state, boards: [...state.boards, board] });
      return toBoardDto(board, state.cards);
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
      const existing = idx === -1 ? undefined : state.boards[idx];
      if (!existing) throw new Error(`看板不存在：${input.dashboardId}`);
      const nextTitle =
        input.title !== undefined ? input.title.trim().slice(0, 80) : existing.title;
      if (!nextTitle) throw new Error("看板名称不能为空");
      const nextFolderId = input.folderId === undefined ? existing.folderId : input.folderId;
      if (nextFolderId !== null && !state.folders.some((f) => f.folderId === nextFolderId)) {
        throw new Error(`看板文件夹不存在：${nextFolderId}`);
      }
      const nextDesc =
        input.description === undefined
          ? existing.description
          : input.description?.trim().slice(0, 240) || undefined;
      const updated: StoredBoard = {
        ...existing,
        title: nextTitle,
        folderId: nextFolderId,
        ...(nextDesc ? { description: nextDesc } : { description: undefined }),
        tags: input.tags === undefined ? existing.tags : normalizeTags(input.tags),
        layout:
          input.layout && isLayout(input.layout)
            ? input.layout
            : isLayout(existing.layout)
              ? existing.layout
              : "balanced",
        theme:
          input.theme && isTheme(input.theme)
            ? input.theme
            : isTheme(existing.theme)
              ? existing.theme
              : "system",
        pinned: input.pinned ?? existing.pinned,
        updatedAt: nowIso(),
      };
      if (!nextDesc) delete updated.description;
      const boards = [...state.boards];
      boards[idx] = updated;
      commit({ ...state, boards });
      return toBoardDto(updated, state.cards);
    },

    deleteBoard(dashboardId: string): { ok: true } {
      if (!state.boards.some((b) => b.dashboardId === dashboardId)) {
        throw new Error(`看板不存在：${dashboardId}`);
      }
      const boards = state.boards.filter((b) => b.dashboardId !== dashboardId);
      const cards = state.cards.filter((c) => c.dashboardId !== dashboardId);
      commit({ ...state, boards, cards });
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
      const boardIdx = state.boards.findIndex((b) => b.dashboardId === input.dashboardId);
      const targetBoard = boardIdx === -1 ? undefined : state.boards[boardIdx];
      if (!targetBoard) throw new Error(`看板不存在：${input.dashboardId}`);
      const title = input.title.trim().slice(0, 80);
      if (!title) throw new Error("卡片标题不能为空");
      const kind: DashboardCardKind = isKind(input.kind) ? input.kind : "note";
      const size: DashboardCardSize = isSize(input.size)
        ? input.size
        : kind === "openui"
          ? "wide"
          : "sm";
      const ts = nowIso();
      const maxOrder = state.cards
        .filter((c) => c.dashboardId === input.dashboardId)
        .reduce((m, c) => Math.max(m, c.sortOrder), -1);
      const card: DashboardCard = {
        cardId: `dcrd_${randomUUID()}`,
        dashboardId: input.dashboardId,
        kind,
        title,
        size,
        sortOrder: maxOrder + 1,
        config: sanitizeConfig(input.config),
        ...(input.sourceSessionId ? { sourceSessionId: input.sourceSessionId } : {}),
        ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      const boards = [...state.boards];
      boards[boardIdx] = { ...targetBoard, updatedAt: ts };
      commit({ ...state, boards, cards: [...state.cards, card] });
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
      const existing = idx === -1 ? undefined : state.cards[idx];
      if (!existing) throw new Error(`卡片不存在：${input.cardId}`);
      const nextTitle =
        input.title !== undefined ? input.title.trim().slice(0, 80) : existing.title;
      if (!nextTitle) throw new Error("卡片标题不能为空");
      const ts = nowIso();
      const updated: DashboardCard = {
        ...existing,
        title: nextTitle,
        kind: input.kind && isKind(input.kind) ? input.kind : existing.kind,
        size: input.size && isSize(input.size) ? input.size : existing.size,
        config: input.config === undefined ? existing.config : sanitizeConfig(input.config),
        updatedAt: ts,
      };
      const cards = [...state.cards];
      cards[idx] = updated;
      const boards = state.boards.map((b) =>
        b.dashboardId === existing.dashboardId ? { ...b, updatedAt: ts } : b,
      );
      commit({ ...state, boards, cards });
      return { ...updated, config: { ...updated.config } };
    },

    deleteCard(cardId: string): { ok: true; dashboardId: string } {
      const existing = state.cards.find((c) => c.cardId === cardId);
      if (!existing) throw new Error(`卡片不存在：${cardId}`);
      const ts = nowIso();
      const cards = state.cards.filter((c) => c.cardId !== cardId);
      const boards = state.boards.map((b) =>
        b.dashboardId === existing.dashboardId ? { ...b, updatedAt: ts } : b,
      );
      commit({ ...state, boards, cards });
      return { ok: true, dashboardId: existing.dashboardId };
    },

    reorderCards(dashboardId: string, cardIds: string[]): DashboardCard[] {
      if (!state.boards.some((b) => b.dashboardId === dashboardId)) {
        throw new Error(`看板不存在：${dashboardId}`);
      }
      const boardCards = state.cards
        .filter((c) => c.dashboardId === dashboardId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
      const byId = new Map(boardCards.map((c) => [c.cardId, c]));
      const orderedIds: string[] = [];
      const seen = new Set<string>();
      for (const id of cardIds) {
        if (byId.has(id) && !seen.has(id)) {
          seen.add(id);
          orderedIds.push(id);
        }
      }
      for (const c of boardCards) {
        if (!seen.has(c.cardId)) orderedIds.push(c.cardId);
      }
      const ts = nowIso();
      const rank = new Map(orderedIds.map((id, i) => [id, i]));
      const cards = state.cards.map((c) => {
        if (c.dashboardId !== dashboardId) return c;
        const nextOrder = rank.get(c.cardId);
        return nextOrder === undefined ? c : { ...c, sortOrder: nextOrder, updatedAt: ts };
      });
      const boards = state.boards.map((b) =>
        b.dashboardId === dashboardId ? { ...b, updatedAt: ts } : b,
      );
      commit({ ...state, boards, cards });
      return cards
        .filter((c) => c.dashboardId === dashboardId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
        .map((c) => ({ ...c, config: { ...c.config } }));
    },
  };
}
