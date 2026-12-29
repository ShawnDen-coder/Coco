import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { AppRouterClient } from "../../../server/src/rpc/router";

const link = new RPCLink({
  url: `${window.location.origin}/api/rpc`,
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
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  PersistentApprovalDto,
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
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "../../../server/src/rpc/router";
