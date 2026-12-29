import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { AppRouterClient } from "../../../server/src/rpc/router";

const link = new RPCLink({
  url: `${typeof window !== "undefined" ? window.location.origin : "http://localhost"}/api/rpc`,
  fetch: (url, init) =>
    globalThis.fetch(url, {
      ...init,
      credentials: "include",
    }),
});

export const orpc: AppRouterClient = createORPCClient(link);

export type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  AttachmentRef,
  AuditLogDto,
  ChangeSetDto,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ConnectorHealthDto,
  DataSnapshotPageDto,
  DatasetRowsPageDto,
  DatasetSummaryDto,
  ExtensionRevisionDto,
  FindingDto,
  InstalledPluginSummaryDto,
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  PersistentApprovalDto,
  PluginIssueDto,
  PluginListDto,
  PluginSummaryDto,
  ProviderInfo,
  QueuedMessage,
  SendDispatch,
  SendResult,
  SessionStatus,
  SessionSummary,
  StandingGrantDto,
  ToolCallView,
  TurnFailure,
  TurnFailureReason,
  UiActionPayload,
  UiActionStateDto,
  WebPluginDescriptorDto,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "../../../server/src/rpc/router";
