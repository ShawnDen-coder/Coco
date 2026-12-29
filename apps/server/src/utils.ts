import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from "./constants.js";

export function nowIso(now: () => number = () => Date.now()): string {
  return new Date(now()).toISOString();
}

export function clampLimit(
  limit: number | undefined,
  defaultLimit = DEFAULT_LIST_LIMIT,
  maxLimit = MAX_LIST_LIMIT,
): number {
  return Math.max(1, Math.min(Math.trunc(limit ?? defaultLimit), maxLimit));
}

export function clampOffset(offset: number | undefined): number {
  return Math.max(0, Math.trunc(offset ?? 0));
}

export function parseJsonOrUndefined<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function parseJsonOrNull<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function isBidiControlCode(code: number): boolean {
  return (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

/**
 * Strips ASCII control characters (and optionally Unicode bidi overrides) from
 * untrusted strings, either collapsing them into spaces or removing them outright.
 */
export function stripControlChars(
  raw: string,
  options: {
    maxLength?: number;
    dropBidi?: boolean;
    replaceWithSpace?: boolean;
  } = {},
): string {
  const { maxLength, dropBidi = false, replaceWithSpace = false } = options;
  let out = "";
  let prevSpace = false;

  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    const isControl = code <= 0x1f || code === 0x7f || (dropBidi && isBidiControlCode(code));
    if (isControl) {
      if (replaceWithSpace && !prevSpace) {
        out += " ";
        prevSpace = true;
      }
      continue;
    }
    out += ch;
    prevSpace = ch === " ";
  }

  const trimmed = out.trim();
  return maxLength !== undefined ? trimmed.slice(0, maxLength) : trimmed;
}
