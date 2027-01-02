export const PLUGIN_NAME = "studio.dashboard";
export const PLUGIN_VERSION = "0.1.0";

export const OP_STATE = "studio.dashboard.state";
export const OP_CREATE_FOLDER = "studio.dashboard.create_folder";
export const OP_UPDATE_FOLDER = "studio.dashboard.update_folder";
export const OP_DELETE_FOLDER = "studio.dashboard.delete_folder";
export const OP_CREATE_BOARD = "studio.dashboard.create_board";
export const OP_UPDATE_BOARD = "studio.dashboard.update_board";
export const OP_DELETE_BOARD = "studio.dashboard.delete_board";
export const OP_CREATE_CARD = "studio.dashboard.create_card";
export const OP_UPDATE_CARD = "studio.dashboard.update_card";
export const OP_DELETE_CARD = "studio.dashboard.delete_card";
export const OP_REORDER_CARDS = "studio.dashboard.reorder_cards";

export type DashboardCardKind = "metric" | "prompt" | "note" | "openui";
export type DashboardCardSize = "sm" | "wide" | "tall" | "lg";
export type DashboardMetricTone = "neutral" | "info" | "success" | "warning" | "danger";
export type DashboardLayoutPreset = "balanced" | "hero" | "sidebar_split" | "magazine" | "compact";
export type DashboardThemeMode = "system" | "light" | "dark";

export interface DashboardCardConfig {
  // metric
  value?: string;
  unit?: string;
  delta?: string;
  caption?: string;
  tone?: DashboardMetricTone;
  // prompt
  prompt?: string;
  hint?: string;
  // note
  body?: string;
  // openui
  code?: string;
}

export interface DashboardFolder {
  folderId: string;
  name: string;
  description?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardCard {
  cardId: string;
  dashboardId: string;
  kind: DashboardCardKind;
  title: string;
  size: DashboardCardSize;
  sortOrder: number;
  config: DashboardCardConfig;
  sourceSessionId?: string;
  sourceMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardBoard {
  dashboardId: string;
  folderId: string | null;
  title: string;
  description?: string;
  tags: string[];
  layout: DashboardLayoutPreset;
  theme: DashboardThemeMode;
  sortOrder: number;
  pinned: boolean;
  cardCount: number;
  cards: DashboardCard[];
  createdAt: string;
  updatedAt: string;
}

export interface DashboardState {
  folders: DashboardFolder[];
  dashboards: DashboardBoard[];
}

export interface DashboardCalls {
  [OP_STATE]: { input: Record<string, never>; output: DashboardState };
  [OP_CREATE_FOLDER]: {
    input: { name: string; description?: string };
    output: DashboardFolder;
  };
  [OP_UPDATE_FOLDER]: {
    input: { folderId: string; name?: string; description?: string | null };
    output: DashboardFolder;
  };
  [OP_DELETE_FOLDER]: {
    input: { folderId: string };
    output: { ok: true; unfiledCount: number };
  };
  [OP_CREATE_BOARD]: {
    input: {
      title: string;
      folderId?: string | null;
      description?: string;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
      pinned?: boolean;
    };
    output: DashboardBoard;
  };
  [OP_UPDATE_BOARD]: {
    input: {
      dashboardId: string;
      title?: string;
      folderId?: string | null;
      description?: string | null;
      tags?: string[];
      layout?: DashboardLayoutPreset;
      theme?: DashboardThemeMode;
      pinned?: boolean;
    };
    output: DashboardBoard;
  };
  [OP_DELETE_BOARD]: {
    input: { dashboardId: string };
    output: { ok: true };
  };
  [OP_CREATE_CARD]: {
    input: {
      dashboardId: string;
      kind: DashboardCardKind;
      title: string;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
      sourceSessionId?: string;
      sourceMessageId?: string;
    };
    output: DashboardCard;
  };
  [OP_UPDATE_CARD]: {
    input: {
      cardId: string;
      title?: string;
      kind?: DashboardCardKind;
      size?: DashboardCardSize;
      config?: DashboardCardConfig;
    };
    output: DashboardCard;
  };
  [OP_DELETE_CARD]: {
    input: { cardId: string };
    output: { ok: true; dashboardId: string };
  };
  [OP_REORDER_CARDS]: {
    input: { dashboardId: string; cardIds: string[] };
    output: DashboardCard[];
  };
}

export const CARD_SIZES: readonly DashboardCardSize[] = ["sm", "wide", "tall", "lg"];
export const CARD_KINDS: readonly DashboardCardKind[] = ["metric", "prompt", "note", "openui"];
export const METRIC_TONES: readonly DashboardMetricTone[] = [
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
];

export const CARD_SIZE_META: Record<
  DashboardCardSize,
  { label: string; shortLabel: string; sidebarSpan: string; canvasSpan: string }
> = {
  sm: {
    label: "小卡片 (1×1)",
    shortLabel: "1×1",
    sidebarSpan: "col-span-1 row-span-1",
    canvasSpan: "col-span-1 row-span-1",
  },
  wide: {
    label: "横宽卡片 (2×1)",
    shortLabel: "2×1",
    sidebarSpan: "col-span-2 row-span-1",
    canvasSpan: "col-span-2 row-span-1",
  },
  tall: {
    label: "竖高卡片 (1×2)",
    shortLabel: "1×2",
    sidebarSpan: "col-span-1 row-span-2",
    canvasSpan: "col-span-1 row-span-2",
  },
  lg: {
    label: "大卡片 (2×2)",
    shortLabel: "2×2",
    sidebarSpan: "col-span-2 row-span-2",
    canvasSpan: "col-span-2 row-span-2",
  },
};

export const CARD_KIND_META: Record<
  DashboardCardKind,
  { label: string; defaultSize: DashboardCardSize }
> = {
  metric: { label: "KPI 指标", defaultSize: "sm" },
  prompt: { label: "快捷指令", defaultSize: "sm" },
  note: { label: "笔记摘要", defaultSize: "wide" },
  openui: { label: "OpenUI 卡片", defaultSize: "wide" },
};

export const METRIC_TONE_LABELS: Record<DashboardMetricTone, string> = {
  neutral: "中性",
  info: "信息",
  success: "向好",
  warning: "关注",
  danger: "告警",
};

export const BENTO_LAYOUTS: readonly DashboardLayoutPreset[] = [
  "balanced",
  "hero",
  "sidebar_split",
  "magazine",
  "compact",
];

export const BENTO_LAYOUT_META: Record<
  DashboardLayoutPreset,
  { label: string; description: string; canvasGrid: string; sidebarGrid: string }
> = {
  balanced: {
    label: "均衡网格",
    description: "经典 Apple Bento 4 列非对称比例，自动适配卡片尺寸。",
    canvasGrid:
      "grid grid-flow-dense auto-rows-[minmax(136px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4",
    sidebarGrid: "grid grid-flow-dense auto-rows-[minmax(112px,auto)] grid-cols-2 gap-3",
  },
  hero: {
    label: "焦点大图",
    description: "首卡通栏视觉焦点，下方展开辅助指标与卡片。",
    canvasGrid:
      "grid grid-flow-dense auto-rows-[minmax(132px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3",
    sidebarGrid: "grid grid-flow-dense auto-rows-[minmax(110px,auto)] grid-cols-2 gap-3",
  },
  sidebar_split: {
    label: "左主右辅",
    description: "左侧宽主栏 + 右侧纵列摘要，适合日报与监控。",
    canvasGrid:
      "grid grid-flow-dense auto-rows-[minmax(132px,auto)] grid-cols-1 gap-4 lg:grid-cols-3",
    sidebarGrid: "grid grid-flow-dense auto-rows-[minmax(110px,auto)] grid-cols-2 gap-3",
  },
  magazine: {
    label: "杂志节奏",
    description: "通栏横幅与宽窄交错排版，适合对外汇报网页。",
    canvasGrid:
      "grid grid-flow-dense auto-rows-[minmax(138px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4",
    sidebarGrid: "grid grid-flow-dense auto-rows-[minmax(112px,auto)] grid-cols-2 gap-3",
  },
  compact: {
    label: "紧凑矩阵",
    description: "整齐等宽 KPI 磁贴网格，适合运维大屏。",
    canvasGrid:
      "grid auto-rows-[minmax(118px,auto)] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4",
    sidebarGrid: "grid auto-rows-[minmax(104px,auto)] grid-cols-2 gap-2.5",
  },
};

export const BOARD_THEMES: readonly DashboardThemeMode[] = ["system", "light", "dark"];

export const BOARD_THEME_META: Record<DashboardThemeMode, { label: string }> = {
  system: { label: "跟随系统" },
  light: { label: "浅色" },
  dark: { label: "深色" },
};

/**
 * Computes Tailwind grid span classes for a Bento card according to the active
 * layout preset and surface width (full canvas/web vs narrow right inspector).
 */
export function getBentoTileClass(
  layout: DashboardLayoutPreset,
  index: number,
  size: DashboardCardSize,
  mode: "canvas" | "sidebar",
): string {
  if (mode === "sidebar") {
    if (layout === "compact") return "col-span-1 row-span-1";
    if (layout === "hero") return index === 0 ? "col-span-2 row-span-2" : "col-span-1 row-span-1";
    if (layout === "sidebar_split") {
      return index % 3 === 0 ? "col-span-2 row-span-1" : "col-span-1 row-span-1";
    }
    if (layout === "magazine") {
      const slot = index % 4;
      if (slot === 0) return "col-span-2 row-span-1";
      if (slot === 3) return "col-span-2 row-span-1";
      return "col-span-1 row-span-1";
    }
    return CARD_SIZE_META[size].sidebarSpan;
  }

  switch (layout) {
    case "compact":
      return "col-span-1 row-span-1";
    case "hero":
      if (index === 0) return "col-span-1 sm:col-span-2 lg:col-span-3 row-span-2";
      if (size === "wide" || size === "lg") return "col-span-1 sm:col-span-2 row-span-1";
      return "col-span-1 row-span-1";
    case "sidebar_split":
      if (index === 0) return "col-span-1 lg:col-span-2 row-span-2";
      if (index % 3 === 0) return "col-span-1 lg:col-span-2 row-span-1";
      return "col-span-1 row-span-1";
    case "magazine": {
      const slot = index % 5;
      if (slot === 0) return "col-span-1 sm:col-span-2 lg:col-span-4 row-span-1";
      if (slot === 1) return "col-span-1 sm:col-span-2 lg:col-span-2 row-span-2";
      if (slot === 2) return "col-span-1 lg:col-span-2 row-span-1";
      return "col-span-1 row-span-1";
    }
    default: {
      if (size === "lg") return "col-span-1 sm:col-span-2 row-span-2";
      if (size === "wide") return "col-span-1 sm:col-span-2 row-span-1";
      if (size === "tall") return "col-span-1 row-span-2";
      return "col-span-1 row-span-1";
    }
  }
}

export function cycleCardSize(current: DashboardCardSize): DashboardCardSize {
  const index = CARD_SIZES.indexOf(current);
  return CARD_SIZES[(index + 1) % CARD_SIZES.length] ?? "sm";
}

export function formatBoardFileName(title: string): string {
  const trimmed = title.trim() || "未命名";
  return trimmed.toLowerCase().endsWith(".board") ? trimmed : `${trimmed}.board`;
}

export function moveArrayItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) next.splice(toIndex, 0, moved);
  return next;
}

export function extractFirstOpenUIBlock(text: string): string | null {
  const match = text.match(/```openui\s*\r?\n([\s\S]*?)```/i);
  const code = match?.[1]?.trim();
  return code || null;
}

export function deriveCardTitleFromMessage(text: string, hasOpenUI: boolean): string {
  if (hasOpenUI) {
    const code = extractFirstOpenUIBlock(text) ?? "";
    const match = code.match(/Card\(\s*"([^"]+)"/);
    if (match?.[1]?.trim()) return match[1].trim().slice(0, 60);
  }
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean);
  return (firstLine ?? "对话摘要").slice(0, 40);
}
