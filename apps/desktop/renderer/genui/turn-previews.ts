import { createContext, useContext, useMemo } from "react";
import type { ToolCallView } from "@/lib/orpc";

export interface TurnDataReadTrace {
  key: string;
  owner: string;
  operationId: string;
  kind: "dataRef" | "previews";
  dataRef?: string;
  previewCount?: number;
  at: string;
}

const MAX_READ_TRACES = 64;
const readTraces = new Map<string, TurnDataReadTrace>();

function recordTurnRead(trace: Omit<TurnDataReadTrace, "key" | "at">): void {
  if (!import.meta.env.DEV) return;
  const key = `${trace.kind}:${trace.owner}:${trace.operationId}`;
  readTraces.delete(key);
  readTraces.set(key, { ...trace, key, at: new Date().toISOString() });
  while (readTraces.size > MAX_READ_TRACES) {
    const oldest = readTraces.keys().next().value;
    if (oldest) readTraces.delete(oldest);
    else break;
  }
}

export function listTurnDataReadTraces(): TurnDataReadTrace[] {
  return [...readTraces.values()].reverse();
}

export function clearTurnDataReadTraces(): void {
  readTraces.clear();
}

/** The provider never spans two answers. Plugins get parsed previews, not tool arguments or callbacks. */
export const TurnTools = createContext<readonly ToolCallView[] | undefined>(undefined);

export function useTurnDataRef(owner: string, operationId: string) {
  const dataRef = useContext(TurnTools)?.findLast(
    (tool) =>
      tool.status === "completed" &&
      tool.outcome === "confirmed" &&
      tool.uiHint?.ownerId === owner &&
      tool.uiHint.operationId === operationId &&
      tool.dataRef,
  )?.dataRef;
  if (import.meta.env.DEV && dataRef) {
    recordTurnRead({ owner, operationId, kind: "dataRef", dataRef });
  }
  return dataRef;
}

export function useTurnPreviews(owner: string, operationId: string): readonly unknown[] {
  const tools = useContext(TurnTools);
  return useMemo(() => {
    const previews: unknown[] = [];
    for (const tool of tools ?? []) {
      if (
        tool.status !== "completed" ||
        tool.outcome !== "confirmed" ||
        tool.uiHint?.ownerId !== owner ||
        tool.uiHint.operationId !== operationId
      )
        continue;
      try {
        const receipt = JSON.parse(tool.output);
        if (
          receipt?.ok === true &&
          (receipt.meta?.ownerId === owner ||
            (receipt.meta?.ownerId === undefined && receipt.meta?.system === owner)) &&
          receipt.meta.system === tool.uiHint.system &&
          receipt.meta?.operationId === operationId &&
          receipt.preview != null
        )
          previews.push(receipt.preview);
      } catch {
        // Historical receipts may be truncated. Do not guess missing data.
      }
    }
    if (import.meta.env.DEV && previews.length > 0) {
      recordTurnRead({ owner, operationId, kind: "previews", previewCount: previews.length });
    }
    return previews.reverse();
  }, [tools, owner, operationId]);
}
