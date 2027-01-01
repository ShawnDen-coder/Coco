import { type ResolvedAppView, resolveAppView } from "@/lib/app-views";
import type { UiActionStateDto } from "@/lib/orpc";
import type { CocoUIAction, ViewEntry } from "@/renderers/block-types";
import { isExternalHttpUrl } from "../../shared/external-url";

export type RpcActionHandler = (
  params?: Record<string, unknown>,
  action?: Extract<CocoUIAction, { layer: "rpc" }>,
) => Promise<UiActionStateDto | undefined> | Promise<void> | UiActionStateDto | undefined;

export interface ActionDispatcherDeps {
  onOpenView?: (target: ResolvedAppView & { messageId?: string; entry?: ViewEntry }) => void;
  onOpenPluginSettings?: (pluginName?: string) => void;
  onPrefillInput: (text: string) => void;
  onAgentAction: (action: Extract<CocoUIAction, { layer: "agent" }>) => Promise<void> | void;
  onBlockedAction?: (reason: string, action: Extract<CocoUIAction, { layer: "rpc" }>) => void;
  getActionState?: (actionId: string) => UiActionStateDto | undefined;
  rpcHandlers?: Record<string, RpcActionHandler>;
}

export const NON_REENTRANT_STATUSES = new Set(["pending", "in_flight", "applied", "unknown"]);

/**
 * Three-layer action dispatcher shared by regular UI and OpenUI blocks:
 *   - local: instant renderer actions (copy, safe open_url, prefill_input, open_view)
 *   - rpc:   deterministic runtime mutations (zero LLM cost), guarded against
 *            streaming/stale/expired cards and duplicate/unknown re-entry
 *   - agent: reasoning actions routed back to Coco via action.submit
 */
export function createActionDispatcher(deps: ActionDispatcherDeps) {
  return async function dispatch(action: CocoUIAction): Promise<UiActionStateDto | undefined> {
    if (action.layer === "local") {
      switch (action.type) {
        case "copy": {
          await navigator.clipboard?.writeText(action.text);
          return undefined;
        }
        case "open_view": {
          const target = resolveAppView(
            action.uri,
            action.entry?.selection ? "selection" : action.entry?.draft ? "draft" : undefined,
          );
          if (!target || !deps.onOpenView) throw new Error("此入口不可用");
          if (target.view.presentation === "inline") {
            if (!action.messageId) throw new Error("请在原回答中打开");
            deps.onOpenView({
              ...target,
              messageId: action.messageId,
              ...(action.entry ? { entry: action.entry } : {}),
            });
          } else deps.onOpenView(target);
          return undefined;
        }
        case "open_plugin_settings": {
          if (!deps.onOpenPluginSettings) throw new Error("此入口不可用");
          deps.onOpenPluginSettings(action.pluginName);
          return undefined;
        }
        case "open_url": {
          if (isExternalHttpUrl(action.url)) {
            window.open(action.url, "_blank", "noopener,noreferrer");
          }
          return undefined;
        }
        case "prefill_input": {
          deps.onPrefillInput(action.text);
          return undefined;
        }
      }
      return undefined;
    }

    if (action.layer === "rpc") {
      const isWrite = action.isWrite !== false;
      if (isWrite && action.cardClosed === false) {
        deps.onBlockedAction?.("卡片尚未生成完成，暂不可执行写操作。", action);
        return undefined;
      }
      if (isWrite && action.cardStale && !action.approvalId) {
        deps.onBlockedAction?.("数据已发生变化，请先刷新后再提交。", action);
        return undefined;
      }
      if (isWrite && action.cardExpired) {
        deps.onBlockedAction?.("数据快照已过期，请先重新查询。", action);
        return undefined;
      }
      if (action.actionId && deps.getActionState) {
        const existing = deps.getActionState(action.actionId);
        if (existing && NON_REENTRANT_STATUSES.has(existing.status)) {
          deps.onBlockedAction?.(
            existing.status === "unknown"
              ? "上次执行结果不确定，已禁止自动重试，请先只读核实。"
              : "该操作正在处理或已执行完成。",
            action,
          );
          return existing;
        }
      }
      const handler = deps.rpcHandlers?.[action.type];
      if (handler) {
        const res = await handler(action.params, action);
        return res ?? undefined;
      }
      return undefined;
    }

    await deps.onAgentAction(action);
    return undefined;
  };
}
