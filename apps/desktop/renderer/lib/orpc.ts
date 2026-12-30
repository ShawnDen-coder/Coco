import type { AppRouterClient } from "@coco/runtime/rpc";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import { getDesktopBridge } from "./desktop";

let pending: Promise<RPCLink<Record<never, never>>> | undefined;
function connect() {
  return new Promise<RPCLink<Record<never, never>>>((resolve, reject) => {
    const desktop = getDesktopBridge();
    if (!desktop) {
      reject(new Error("请从 Coco 桌面应用启动"));
      return;
    }
    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
    }
    function receive(event: MessageEvent) {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        event.data !== "coco:runtime-port" ||
        event.ports.length !== 1
      )
        return;
      const port = event.ports[0];
      if (!port) return;
      cleanup();
      const link = new RPCLink({ port });
      // Discard the transport only. The stream owns resynchronization; never
      // replay a request here because a write may already have taken effect.
      port.addEventListener(
        "close",
        () => {
          pending = undefined;
        },
        { once: true },
      );
      port.start();
      resolve(link);
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("本地运行时连接超时"));
    }, 10000);
    window.addEventListener("message", receive);
    desktop.connectRuntime();
  });
}
export const orpc: AppRouterClient = createORPCClient({
  async call(path, input, options) {
    pending ??= connect().catch((err) => {
      pending = undefined;
      throw err;
    });
    return (await pending).call(path, input, options);
  },
});

export type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  AttachmentRef,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  DataSnapshotPageDto,
  ExtensionRevisionDto,
  FindingDto,
  InstalledPluginSummaryDto,
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  PluginIssueDto,
  PluginListDto,
  PluginSummaryDto,
  ProviderInfo,
  QueuedMessage,
  SendDispatch,
  SendResult,
  SessionStatus,
  SessionSummary,
  ToolCallView,
  TurnFailure,
  TurnFailureReason,
  UiActionPayload,
  UiActionStateDto,
  WebPluginDescriptorDto,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "@coco/runtime/rpc";
