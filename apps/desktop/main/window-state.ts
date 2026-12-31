import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type ResolvedWindowTheme = "light" | "dark";

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PersistedWindowState {
  theme?: ResolvedWindowTheme;
  bounds?: WindowBounds;
  isMaximized?: boolean;
  zoomFactor?: number;
}

export const ZOOM_FACTOR_MIN = 0.8;
export const ZOOM_FACTOR_MAX = 1.3;
export const ZOOM_FACTOR_STEP = 0.1;
export const ZOOM_FACTOR_DEFAULT = 1.0;

export function clampZoomFactor(value: number): number {
  if (!Number.isFinite(value)) return ZOOM_FACTOR_DEFAULT;
  const clamped = Math.min(ZOOM_FACTOR_MAX, Math.max(ZOOM_FACTOR_MIN, value));
  return Math.round(clamped * 100) / 100;
}

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 840;
const MIN_WIDTH = 920;
const MIN_HEIGHT = 640;
const MIN_VISIBLE_PX = 80;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseWindowState(raw: unknown): PersistedWindowState {
  if (!raw || typeof raw !== "object") return {};
  const record = raw as Record<string, unknown>;
  const result: PersistedWindowState = {};

  if (record.theme === "light" || record.theme === "dark") {
    result.theme = record.theme;
  }
  if (typeof record.isMaximized === "boolean") {
    result.isMaximized = record.isMaximized;
  }
  if (isFiniteNumber(record.zoomFactor)) {
    result.zoomFactor = clampZoomFactor(record.zoomFactor);
  }

  const rawBounds = record.bounds;
  if (rawBounds && typeof rawBounds === "object") {
    const b = rawBounds as Record<string, unknown>;
    if (isFiniteNumber(b.width) && isFiniteNumber(b.height)) {
      const bounds: WindowBounds = {
        width: Math.max(MIN_WIDTH, Math.round(b.width)),
        height: Math.max(MIN_HEIGHT, Math.round(b.height)),
      };
      if (isFiniteNumber(b.x) && isFiniteNumber(b.y)) {
        bounds.x = Math.round(b.x);
        bounds.y = Math.round(b.y);
      }
      result.bounds = bounds;
    }
  }

  return result;
}

export function resolveInitialWindowTheme(
  storedTheme: ResolvedWindowTheme | undefined,
  systemShouldUseDarkColors: boolean,
): ResolvedWindowTheme {
  return storedTheme ?? (systemShouldUseDarkColors ? "dark" : "light");
}

function overlapLength(aStart: number, aSize: number, bStart: number, bSize: number): number {
  return Math.max(0, Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart));
}

/**
 * Ensures restored bounds stay reachable on at least one currently attached display.
 * Falls back to centered default size if the previous monitor was disconnected.
 */
export function validateBoundsOnDisplays(
  bounds: WindowBounds | undefined,
  displays: DisplayWorkArea[],
): WindowBounds {
  if (!bounds) {
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }

  const width = Math.max(MIN_WIDTH, bounds.width);
  const height = Math.max(MIN_HEIGHT, bounds.height);

  if (bounds.x === undefined || bounds.y === undefined || displays.length === 0) {
    return { width, height };
  }

  const isVisible = displays.some(
    (area) =>
      overlapLength(bounds.x as number, width, area.x, area.width) >= MIN_VISIBLE_PX &&
      overlapLength(bounds.y as number, height, area.y, area.height) >= MIN_VISIBLE_PX,
  );

  if (!isVisible) {
    return { width: Math.min(width, DEFAULT_WIDTH), height: Math.min(height, DEFAULT_HEIGHT) };
  }

  return { x: bounds.x, y: bounds.y, width, height };
}

export function loadWindowState(filePath: string): PersistedWindowState {
  try {
    if (!existsSync(filePath)) return {};
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return parseWindowState(parsed);
  } catch {
    return {};
  }
}

export function saveWindowState(filePath: string, state: PersistedWindowState): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp`;
    writeFileSync(tempPath, JSON.stringify(state, null, 2), "utf8");
    renameSync(tempPath, filePath);
  } catch {
    // Non-fatal persistence failure.
  }
}
