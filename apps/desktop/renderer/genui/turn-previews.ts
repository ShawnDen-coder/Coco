import { createContext, useContext, useMemo } from "react";
import type { ToolCallView } from "@/lib/orpc";

/** The provider never spans two answers. Plugins get parsed previews, not tool arguments or callbacks. */
export const TurnTools = createContext<readonly ToolCallView[] | undefined>(undefined);

export function useTurnDataRef(owner: string, operationId: string) {
  return useContext(TurnTools)?.findLast(
    (tool) =>
      tool.status === "completed" &&
      tool.outcome === "confirmed" &&
      tool.uiHint?.ownerId === owner &&
      tool.uiHint.operationId === operationId &&
      tool.dataRef,
  )?.dataRef;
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
    return previews.reverse();
  }, [tools, owner, operationId]);
}
