import { createHash } from "node:crypto";
import { DEFAULT_INLINE_TEXT_LEN } from "../constants.js";
import type { RiskLevel } from "../types/primitives.js";
import { stripControlChars } from "../utils.js";

export const RISK_ORDER: Readonly<Record<RiskLevel, number>> = {
  read: 0,
  draft_write: 1,
  prod_write: 2,
  destructive: 3,
};

export function maxRiskLevel(levels: readonly RiskLevel[]): RiskLevel {
  let highest: RiskLevel = "read";
  for (const level of levels) {
    if (RISK_ORDER[level] > RISK_ORDER[highest]) {
      highest = level;
    }
  }
  return highest;
}

export function isRiskAtMost(level: RiskLevel, limit: RiskLevel): boolean {
  return RISK_ORDER[level] <= RISK_ORDER[limit];
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(normalizeForCanonicalJson);
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] !== undefined) {
        sorted[key] = normalizeForCanonicalJson(obj[key]);
      }
    }
    return sorted;
  }
  return String(value);
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(normalizeForCanonicalJson(value));
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function computeCanonicalArgsHash(args: unknown): string {
  return sha256Hex(canonicalizeJson(args));
}

export function computePreimageHash(preimage: unknown): string {
  return sha256Hex(canonicalizeJson(preimage));
}

/**
 * Strips ASCII control characters and Unicode bidi overrides from untrusted
 * external text before forwarding summaries into LLM prompts or logs.
 */
export function sanitizeInline(raw: string, maxLength = DEFAULT_INLINE_TEXT_LEN): string {
  return stripControlChars(raw, {
    maxLength,
    dropBidi: true,
    replaceWithSpace: true,
  });
}
