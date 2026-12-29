import { createContext, useContext } from "react";
import type { UiActionStateDto } from "@/lib/orpc";
import type { CocoUIAction } from "@/renderers/BlockRegistry";

export interface OpenUICardContextValue {
  cardId: string;
  sessionId: string;
  closed: boolean;
  isStreaming: boolean;
  entityUris: string[];
  sourceDataRef?: string;
  expectedPreimageHash?: string;
  stale: boolean;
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

export function deriveCardActionId(input: {
  cardId: string;
  explicitId?: string;
  operationId?: string;
  actionType: string;
  label: string;
}): string {
  const explicit = input.explicitId?.trim();
  if (explicit) return explicit;
  const slug = `${input.operationId ?? input.actionType}:${input.label}`
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${input.cardId}:${slug || "action"}`;
}
