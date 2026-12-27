import type { CocoUIAction } from "@/renderers/BlockRegistry";

export type RpcActionHandler = (params?: Record<string, unknown>) => Promise<void> | void;

export interface ActionDispatcherDeps {
  onPrefillInput: (text: string) => void;
  onAgentAction: (action: Extract<CocoUIAction, { layer: "agent" }>) => Promise<void> | void;
  rpcHandlers?: Record<string, RpcActionHandler>;
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Three-layer action dispatcher shared by regular UI and future OpenUI blocks:
 *   - local: instant browser-only actions (copy, safe open_url, prefill_input)
 *   - rpc:   deterministic server mutations (zero LLM cost)
 *   - agent: reasoning actions routed back to Coco via action.submit
 */
export function createActionDispatcher(deps: ActionDispatcherDeps) {
  return async function dispatch(action: CocoUIAction): Promise<void> {
    if (action.layer === "local") {
      switch (action.type) {
        case "copy": {
          await navigator.clipboard?.writeText(action.text);
          return;
        }
        case "open_url": {
          if (isSafeExternalUrl(action.url)) {
            window.open(action.url, "_blank", "noopener,noreferrer");
          }
          return;
        }
        case "prefill_input": {
          deps.onPrefillInput(action.text);
          return;
        }
      }
      return;
    }

    if (action.layer === "rpc") {
      const handler = deps.rpcHandlers?.[action.type];
      if (handler) {
        await handler(action.params);
      }
      return;
    }

    await deps.onAgentAction(action);
  };
}
