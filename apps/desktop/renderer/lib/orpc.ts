import type { AppRouterClient } from "@coco/runtime/rpc";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";

let pending: Promise<RPCLink<Record<never, never>>> | undefined;
function connect() {
  return new Promise<RPCLink<Record<never, never>>>((resolve, reject) => {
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
    window.cocoDesktop.connectRuntime();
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
  AuditLogDto,
  BillingKind,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  DataSnapshotPageDto,
  ExtensionRevisionDto,
  ForkSessionInput,
  ForkSessionResult,
  GatewayPresetDto,
  GatewayProbeResult,
  InstalledPluginSummaryDto,
  JobRunSummaryDto,
  JobSummaryDto,
  MessageQuote,
  ModelInfo,
  PlanStep,
  PlanStepStatus,
  PluginIssueDto,
  PluginListDto,
  PluginSummaryDto,
  ProbeGatewayInput,
  ProviderInfo,
  QueuedMessage,
  RemoveQueuedOutcome,
  RemoveQueuedResult,
  ReorderQueuedOutcome,
  ReorderQueuedResult,
  SaveGatewayInput,
  ScheduleDraft,
  ScheduledModelDto,
  ScheduleTargetModeDto,
  SelectModelInput,
  SendDispatch,
  SendResult,
  SessionStatus,
  SessionSummary,
  ThinkingLevel,
  ToolCallView,
  TurnAttention,
  TurnAttentionKind,
  TurnDebugContext,
  TurnDebugWidgetDropReason,
  TurnFailure,
  TurnFailureReason,
  TurnMeta,
  TurnUsage,
  UiActionPayload,
  UiActionStateDto,
  UpdateQueuedOutcome,
  UpdateQueuedResult,
  WebPluginDescriptorDto,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
  WorkspaceFolderDto,
} from "@coco/runtime/rpc";
