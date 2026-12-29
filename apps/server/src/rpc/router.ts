import type { RouterClient } from "@orpc/server";
import { authRouter } from "./routes/auth.js";
import { actionRouter, chatRouter } from "./routes/chat.js";
import {
  connectorRouter,
  dataRefRouter,
  datasetRouter,
  schedulerRouter,
} from "./routes/foundation.js";
import {
  approvalRouter,
  auditRouter,
  changesetRouter,
  extensionRouter,
  findingRouter,
  grantRouter,
  pluginRouter,
} from "./routes/governance.js";
import { modelRouter, providerRouter } from "./routes/model.js";
import { sessionRouter } from "./routes/session.js";

export type { RpcContext } from "./routes/shared.js";

export const appRouter = {
  auth: authRouter,
  session: sessionRouter,
  chat: chatRouter,
  action: actionRouter,
  model: modelRouter,
  provider: providerRouter,
  connector: connectorRouter,
  dataset: datasetRouter,
  scheduler: schedulerRouter,
  approval: approvalRouter,
  audit: auditRouter,
  grant: grantRouter,
  changeset: changesetRouter,
  finding: findingRouter,
  extension: extensionRouter,
  plugin: pluginRouter,
  dataRef: dataRefRouter,
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
export type {
  ActionInput,
  ActionResult,
  ActiveModel,
  ApprovalRecord,
  ArchiveSessionInput,
  AttachmentRef,
  AuditLogDto,
  ChangeSetDto,
  ChatMessage,
  ClientCapabilities,
  CocoEvent,
  CocoSnapshot,
  ConnectorHealthDto,
  CreateSessionInput,
  DataSnapshotPageDto,
  DatasetRowsPageDto,
  DatasetSummaryDto,
  DispatchQueuedInput,
  ExtensionRevisionDto,
  FindingDto,
  InstalledPluginSummaryDto,
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  PersistentApprovalDto,
  PinSessionInput,
  PluginIssueDto,
  PluginListDto,
  PluginSummaryDto,
  PrincipalSummary,
  ProviderInfo,
  QueuedMessage,
  RenameSessionInput,
  SelectModelInput,
  SendDispatch,
  SendInput,
  SendResult,
  SessionStatus,
  SessionSummary,
  SetApiKeyInput,
  StandingGrantDto,
  ThinkingLevel,
  ToolCallView,
  TurnFailure,
  TurnFailureReason,
  UiActionMeta,
  UiActionPayload,
  UiActionStateDto,
  WebPluginDescriptorDto,
  WithdrawQueuedInput,
  WithdrawQueuedOutcome,
  WithdrawQueuedResult,
} from "./types.js";
