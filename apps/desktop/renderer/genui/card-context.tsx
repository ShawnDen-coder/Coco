import { createContext, useContext } from "react";
import type { UiActionStateDto } from "@/lib/orpc";
import type { CocoUIAction } from "@/renderers/block-types";

export interface OpenUICardContextValue {
  cardId: string;
  sessionId: string;
  closed: boolean;
  isStreaming: boolean;
  entityUris: string[];
  sourceDataRef?: string;
  expectedPreimageHash?: string;
  stale: boolean;
  isTargetStale?: (uris: string[], expected?: string) => boolean;
  expired: boolean;
  actionStates: Record<string, UiActionStateDto>;
  markExpired: () => void;
  getField: (name: string) => unknown;
  setField: (name: string, value: unknown) => void;
  declareField: (name: string, initialValue: unknown) => void;
  getDirtyFields: () => Record<string, unknown>;
  dispatchAction: (action: CocoUIAction) => void;
}

export const OpenUICardContext = createContext<OpenUICardContextValue | null>(null);

export function useOpenUICardContext(): OpenUICardContextValue {
  const ctx = useContext(OpenUICardContext);
  if (!ctx) {
    throw new Error("OpenUI component must render inside OpenUICardContext.Provider");
  }
  return ctx;
}

function hashShortFnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function deriveCardActionId(input: {
  cardId: string;
  explicitId?: string;
  operationId?: string;
  actionType: string;
  label: string;
}): string {
  const explicit = input.explicitId?.trim();
  if (explicit) return explicit;
  const raw = `${input.operationId ?? input.actionType}:${input.label}`.trim();
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const needsHash = slug !== raw.toLowerCase() || slug.length > 56;
  const shortSlug = slug.slice(0, needsHash ? 48 : 64).replace(/-+$/g, "");
  const suffix = needsHash
    ? `${shortSlug ? `${shortSlug}-` : ""}${hashShortFnv1a(raw)}`
    : shortSlug || "action";
  return `${input.cardId}:${suffix}`;
}
