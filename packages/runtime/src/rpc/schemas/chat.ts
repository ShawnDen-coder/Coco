import { type AppViewRoute, isAppViewRoute, MAX_APP_VIEWS } from "@coco/app-protocol";
import { z } from "zod";
import { GatewayPresetIdSchema, GatewayProtocolSchema } from "../../gateway-presets.js";
import {
  ApprovalDecisionSchema,
  type PlanStep,
  PlanStepSchema,
  type PlanStepStatus,
  type ScheduleDraft,
  ScheduleDraftSchema,
  StepOutcomeSchema,
  ToolUiHintSchema,
} from "../../types/primitives.js";
import { UiActionStateDtoSchema } from "./domain.js";

export type { PlanStep, PlanStepStatus, ScheduleDraft };

export const ClientCapabilitiesSchema = z.object({
  genui: z.enum(["openui", "none"]).default("none"),
  widgets: z
    .array(z.object({ ownerId: z.string().min(1).max(120), name: z.string().min(1).max(64) }))
    .max(512)
    .optional(),
  enabledMcpServers: z.array(z.string().min(1)).optional(),
  appViews: z
    .array(z.custom<AppViewRoute>(isAppViewRoute))
    .max(MAX_APP_VIEWS)
    .refine(
      (routes) => new Set(routes.map((route) => route.path)).size === routes.length,
      "Duplicate app view path",
    )
    .optional(),
});
export type ClientCapabilities = z.infer<typeof ClientCapabilitiesSchema>;

export const SessionStatusSchema = z.enum(["idle", "running", "waiting_approval"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const ThinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const BillingKindSchema = z.enum(["usage", "subscription", "gateway"]);
export type BillingKind = z.infer<typeof BillingKindSchema>;

export const ModelInfoSchema = z.object({
  provider: z.string(),
  providerName: z.string().optional(),
  modelId: z.string(),
  label: z.string(),
  configured: z.boolean(),
  unavailableReason: z.string().optional(),
  supportsThinking: z.boolean(),
  thinkingLevels: z.array(ThinkingLevelSchema),
  connectionId: z.string().optional(),
  billing: BillingKindSchema,
  presetId: GatewayPresetIdSchema.optional(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const ActiveModelSchema = z.object({
  connectionId: z.string().optional(),
  provider: z.string(),
  modelId: z.string(),
  thinkingLevel: z.string().optional(),
});
export type ActiveModel = z.infer<typeof ActiveModelSchema>;

export const ApprovalRecordSchema = z.object({
  approvalId: z.string(),
  turnId: z.string(),
  toolCallId: z.string(),
  toolName: z.string(),
  riskLevel: z.enum(["medium", "high"]),
  preview: z.string(),
  expiresAt: z.string(),
  scheduleDraft: ScheduleDraftSchema.optional(),
});
export type ApprovalRecord = z.infer<typeof ApprovalRecordSchema>;

export const ToolCallViewSchema = z.object({
  toolCallId: z.string(),
  toolName: z.string(),
  argsSummary: z.string(),
  output: z.string(),
  status: z.enum(["running", "completed", "error"]),
  durationMs: z.number().optional(),
  dataRef: z.string().optional(),
  hasMore: z.boolean().optional(),
  outcome: StepOutcomeSchema.optional(),
  recoveryHint: z.string().optional(),
  uiHint: ToolUiHintSchema.optional(),
  steps: z.array(PlanStepSchema).max(24).optional(),
});
export type ToolCallView = z.infer<typeof ToolCallViewSchema>;

export const UiActionMetaSchema = z.object({
  id: z.string(),
  actionType: z.string(),
  label: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  formState: z.record(z.string(), z.unknown()).optional(),
});
export type UiActionMeta = z.infer<typeof UiActionMetaSchema>;

export const MAX_QUOTE_TEXT_LEN = 50_000;
export const MAX_QUOTES_PER_MESSAGE = 12;

export const MessageQuoteSchema = z.object({
  id: z.string().min(1).max(128),
  sourceMessageId: z.string().min(1).max(128),
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(MAX_QUOTE_TEXT_LEN),
  createdAt: z.string().optional(),
});
export type MessageQuote = z.infer<typeof MessageQuoteSchema>;

export const TurnUsageSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  reasoning: z.number().nonnegative().optional(),
  cacheRead: z.number().nonnegative().optional(),
  cacheWrite: z.number().nonnegative().optional(),
  costTotal: z.number().nonnegative().optional(),
  costFromProvider: z.boolean().optional(),
});
export type TurnUsage = z.infer<typeof TurnUsageSchema>;

export const TurnMetaSchema = z.object({
  model: ActiveModelSchema.optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
  usage: TurnUsageSchema.optional(),
  outputTokensPerSec: z.number().nonnegative().optional(),
  stopReason: z.string().optional(),
});
export type TurnMeta = z.infer<typeof TurnMetaSchema>;

export const ChatMessageSchema = z.object({
  id: z.string(),
  leafEntryId: z.string().optional(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  thinking: z.string().optional(),
  toolCalls: z.array(ToolCallViewSchema).optional(),
  uiAction: UiActionMetaSchema.optional(),
  quotes: z.array(MessageQuoteSchema).max(MAX_QUOTES_PER_MESSAGE).optional(),
  turnMeta: TurnMetaSchema.optional(),
  timestamp: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const TurnFailureReasonSchema = z.enum([
  "interrupted_by_restart",
  "start_timeout",
  "prompt_failed",
]);
export type TurnFailureReason = z.infer<typeof TurnFailureReasonSchema>;

export const TurnFailureSchema = z.object({
  reason: TurnFailureReasonSchema,
  message: z.string(),
  at: z.string(),
});
export type TurnFailure = z.infer<typeof TurnFailureSchema>;

export const TurnAttentionKindSchema = z.enum(["blocked", "tool_error"]);
export type TurnAttentionKind = z.infer<typeof TurnAttentionKindSchema>;

export const TurnAttentionSchema = z.object({
  kind: TurnAttentionKindSchema,
  message: z.string(),
  at: z.string(),
});
export type TurnAttention = z.infer<typeof TurnAttentionSchema>;

export const QueuedMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  mode: z.enum(["steer", "follow_up"]),
  paused: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  uiAction: UiActionMetaSchema.optional(),
  quotes: z.array(MessageQuoteSchema).max(MAX_QUOTES_PER_MESSAGE).optional(),
  model: ActiveModelSchema.optional(),
  attachmentNames: z.array(z.string()).max(20).optional(),
});
export type QueuedMessage = z.infer<typeof QueuedMessageSchema>;

export const SessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  customTitle: z.string().optional(),
  groupId: z.string().optional(),
  cwd: z.string().optional(),
  parentSessionId: z.string().optional(),
  placement: z.enum(["side-panel"]).optional(),
  forkedFromSessionId: z.string().optional(),
  status: SessionStatusSchema,
  archived: z.boolean(),
  pinned: z.boolean().default(false),
  unread: z.boolean().default(false),
  messageCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  model: ActiveModelSchema.nullable(),
  pendingApprovalCount: z.number(),
  queuedCount: z.number().default(0),
  lastError: z.string().optional(),
  lastTurnFailure: TurnFailureSchema.optional(),
  lastTurnAttention: TurnAttentionSchema.optional(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const TurnDebugWidgetDropReasonSchema = z.enum([
  "owner_not_relevant",
  "not_installed_by_client",
  "budget_or_limit",
]);
export type TurnDebugWidgetDropReason = z.infer<typeof TurnDebugWidgetDropReasonSchema>;

export const TurnDebugContextSchema = z.object({
  sessionId: z.string(),
  capturedAt: z.string(),
  genui: z.enum(["openui", "none"]),
  relevantOwners: z.array(z.string()),
  directTools: z.array(z.string()),
  directMcpTools: z.array(z.string()),
  selectedWidgets: z.array(z.object({ ownerId: z.string(), name: z.string() })),
  droppedWidgets: z.array(
    z.object({
      ownerId: z.string(),
      name: z.string(),
      reason: TurnDebugWidgetDropReasonSchema,
    }),
  ),
  widgetPromptBytes: z.number().int().nonnegative(),
  appViews: z.array(z.object({ path: z.string(), owner: z.string() })),
});
export type TurnDebugContext = z.infer<typeof TurnDebugContextSchema>;

export const CocoSnapshotSchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  status: SessionStatusSchema,
  messages: z.array(ChatMessageSchema),
  pinnedHistoryId: z.string().optional(),
  forkedFrom: z
    .object({
      sessionId: z.string(),
      messageId: z.string().optional(),
    })
    .optional(),
  activeTurnId: z.string().optional(),
  activeTurnText: z.string(),
  activeTurnThinking: z.string(),
  activeTools: z.array(ToolCallViewSchema),
  pendingApprovals: z.array(ApprovalRecordSchema),
  queuedMessages: z.array(QueuedMessageSchema).default([]),
  startingSince: z.string().optional(),
  lastTurnFailure: TurnFailureSchema.optional(),
  lastTurnAttention: TurnAttentionSchema.optional(),
  activeModel: ActiveModelSchema.nullable(),
  serverEpoch: z.number().int().nonnegative().default(0),
  lastSeq: z.number(),
});
export type CocoSnapshot = z.infer<typeof CocoSnapshotSchema>;

const EventBase = {
  seq: z.number(),
  ts: z.string(),
  sessionId: z.string().optional(),
};

export const CocoEventSchema = z.discriminatedUnion("type", [
  z.object({ ...EventBase, type: z.literal("resync_required") }),
  z.object({ ...EventBase, type: z.literal("session_status"), status: SessionStatusSchema }),
  z.object({ ...EventBase, type: z.literal("session_reset"), sessionId: z.string() }),
  z.object({ ...EventBase, type: z.literal("session_updated"), session: SessionSummarySchema }),
  z.object({ ...EventBase, type: z.literal("session_deleted"), sessionId: z.string() }),
  z.object({
    ...EventBase,
    type: z.literal("pinned_message_changed"),
    sessionId: z.string(),
    historyId: z.string().nullable(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("model_changed"),
    connectionId: z.string().optional(),
    provider: z.string(),
    modelId: z.string(),
    thinkingLevel: z.string().optional(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("user_message"),
    message: ChatMessageSchema,
  }),
  z.object({
    ...EventBase,
    type: z.literal("turn_start"),
    turnId: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("text_delta"),
    turnId: z.string(),
    delta: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("thinking_delta"),
    turnId: z.string(),
    delta: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("tool_start"),
    turnId: z.string(),
    toolCallId: z.string(),
    toolName: z.string(),
    argsSummary: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("tool_update"),
    turnId: z.string(),
    toolCallId: z.string(),
    outputDelta: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("tool_end"),
    turnId: z.string(),
    toolCallId: z.string(),
    isError: z.boolean(),
    resultSummary: z.string(),
    durationMs: z.number().optional(),
    dataRef: z.string().optional(),
    hasMore: z.boolean().optional(),
    outcome: StepOutcomeSchema.optional(),
    recoveryHint: z.string().optional(),
    uiHint: ToolUiHintSchema.optional(),
    steps: z.array(PlanStepSchema).max(24).optional(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("approval_required"),
    approval: ApprovalRecordSchema,
  }),
  z.object({
    ...EventBase,
    type: z.literal("approval_resolved"),
    approvalId: z.string(),
    decision: z.enum(["approve", "deny", "timeout"]),
  }),
  z.object({
    ...EventBase,
    type: z.literal("turn_end"),
    turnId: z.string(),
    stopReason: z.enum(["completed", "aborted", "error"]),
    transcript: z
      .object({
        optimisticIds: z.array(z.string()),
        messages: z.array(ChatMessageSchema),
      })
      .optional(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("queue_updated"),
    items: z.array(QueuedMessageSchema),
  }),
  z.object({
    ...EventBase,
    type: z.literal("turn_failure"),
    failure: TurnFailureSchema.nullable(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("turn_attention"),
    attention: TurnAttentionSchema.nullable(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("ui_action_updated"),
    state: UiActionStateDtoSchema,
  }),
  z.object({
    ...EventBase,
    type: z.literal("entity_invalidated"),
    entityUris: z.array(z.string()),
    newPreimageHash: z.string().optional(),
    sourceActionId: z.string().optional(),
    reason: z.string(),
  }),
  z.object({
    ...EventBase,
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);
export type CocoEvent = z.infer<typeof CocoEventSchema>;

export const AttachmentRefSchema = z.object({
  attachmentId: z.string().min(1).max(128),
  name: z.string().min(1).max(240),
  path: z.string().min(1).max(1024),
  mimeType: z.string().max(128),
  size: z.number().nonnegative(),
});
export type AttachmentRef = z.infer<typeof AttachmentRefSchema>;

export const SendInputSchema = z.object({
  expectedModel: ActiveModelSchema.nullable().optional(),
  sessionId: z.string().min(1).max(128).optional(),
  text: z.string().trim().min(1).max(200_000),
  attachments: z.array(AttachmentRefSchema).max(20).optional(),
  quotes: z.array(MessageQuoteSchema).max(MAX_QUOTES_PER_MESSAGE).optional(),
  mode: z.enum(["auto", "steer", "follow_up", "interrupt"]).default("auto"),
  capabilities: ClientCapabilitiesSchema.default({ genui: "none" }),
  clientRequestId: z.string().max(128).optional(),
});
export type SendInput = z.infer<typeof SendInputSchema>;

export const WithdrawQueuedInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  itemId: z.string().min(1),
});
export type WithdrawQueuedInput = z.infer<typeof WithdrawQueuedInputSchema>;

export const ReorderQueuedInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  itemId: z.string().min(1),
  targetIndex: z.number().int().nonnegative(),
});
export type ReorderQueuedInput = z.infer<typeof ReorderQueuedInputSchema>;

export const UpdateQueuedInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  itemId: z.string().min(1),
  text: z.string().trim().min(1).max(200_000),
});
export type UpdateQueuedInput = z.infer<typeof UpdateQueuedInputSchema>;

export const RemoveQueuedInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  itemId: z.string().min(1),
});
export type RemoveQueuedInput = z.infer<typeof RemoveQueuedInputSchema>;

export const DispatchQueuedInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  itemId: z.string().min(1),
  mode: z.enum(["auto", "interrupt"]).default("auto"),
  capabilities: ClientCapabilitiesSchema.default({ genui: "none" }),
});
export type DispatchQueuedInput = z.infer<typeof DispatchQueuedInputSchema>;

export const ActionInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("approval"),
    sessionId: z.string().min(1).optional(),
    id: z.string().min(1),
    payload: z.object({
      decision: ApprovalDecisionSchema,
    }),
  }),
  z.object({
    kind: z.literal("ui_action"),
    sessionId: z.string().min(1).optional(),
    id: z.string().min(1),
    capabilities: ClientCapabilitiesSchema.default({ genui: "none" }),
    payload: z.object({
      actionType: z.string().min(1),
      label: z.string().optional(),
      params: z.record(z.string(), z.unknown()).optional(),
      formState: z.record(z.string(), z.unknown()).optional(),
    }),
  }),
]);
export type ActionInput = z.infer<typeof ActionInputSchema>;

export const SelectModelInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  provider: z.string().min(1),
  connectionId: z.string().optional(),
  confirmConnectionChange: z.boolean().optional(),
  modelId: z.string().min(1),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type SelectModelInput = z.infer<typeof SelectModelInputSchema>;

export const CreateSessionInputSchema = z.object({
  reuseEmpty: z.boolean().optional(),
  title: z.string().trim().max(120).optional(),
  groupId: z.string().trim().max(64).optional(),
  parentSessionId: z.string().trim().min(1).max(128).optional(),
  placement: z.enum(["side-panel"]).optional(),
});
export type CreateSessionInput = z.infer<typeof CreateSessionInputSchema>;

export const PinMessageInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  historyId: z.string().min(1).max(128).nullable(),
});
export type PinMessageInput = z.infer<typeof PinMessageInputSchema>;

export const ForkSessionInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  upToMessageId: z.string().min(1).max(128),
  mode: z.enum(["branch", "text"]).default("branch"),
  title: z.string().trim().max(120).optional(),
  prefillUserText: z.string().max(200_000).optional(),
  beforeMessage: z.boolean().optional(),
});
export type ForkSessionInput = z.infer<typeof ForkSessionInputSchema>;

export const RenameSessionInputSchema = z.object({
  sessionId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
});
export type RenameSessionInput = z.infer<typeof RenameSessionInputSchema>;

export const ArchiveSessionInputSchema = z.object({
  sessionId: z.string().min(1),
  archived: z.boolean(),
});
export type ArchiveSessionInput = z.infer<typeof ArchiveSessionInputSchema>;

export const PinSessionInputSchema = z.object({
  sessionId: z.string().min(1),
  pinned: z.boolean(),
});
export type PinSessionInput = z.infer<typeof PinSessionInputSchema>;

export const WorkspaceFolderDtoSchema = z.object({
  folderId: z.string().min(1),
  name: z.string().min(1).max(60),
  path: z.string().min(1),
  sortOrder: z.number().int(),
  collapsed: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkspaceFolderDto = z.infer<typeof WorkspaceFolderDtoSchema>;

export const CreateFolderInputSchema = z.object({
  path: z.string().trim().min(1).max(1024),
  name: z.string().trim().min(1).max(60).optional(),
});
export type CreateFolderInput = z.infer<typeof CreateFolderInputSchema>;

export const RenameFolderInputSchema = z.object({
  folderId: z.string().min(1),
  name: z.string().trim().min(1).max(60),
});
export type RenameFolderInput = z.infer<typeof RenameFolderInputSchema>;

export const SetFolderCollapsedInputSchema = z.object({
  folderId: z.string().min(1),
  collapsed: z.boolean(),
});
export type SetFolderCollapsedInput = z.infer<typeof SetFolderCollapsedInputSchema>;

export const ProviderInfoSchema = z.object({
  subscriptionLogin: z.string().optional(),
  browserLogin: z.boolean().optional(),
  accountId: z.string().optional(),
  accounts: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  notice: z.string().optional(),
  providerId: z.string(),
  connectionId: z.string().optional(),
  billing: BillingKindSchema,
  kind: z.enum(["builtin", "gateway"]).optional(),
  presetId: GatewayPresetIdSchema.optional(),
  baseUrl: z.string().optional(),
  protocol: GatewayProtocolSchema.optional(),
  modelsUrl: z.string().optional(),
  allowInsecureHttp: z.boolean().optional(),
  hasApiKey: z.boolean().optional(),
  manualModels: z.string().optional(),
  lastCheckedAt: z.number().optional(),
  name: z.string(),
  configured: z.boolean(),
  modelCount: z.number(),
  balance: z
    .object({
      available: z.boolean(),
      observedAt: z.number(),
      amounts: z.array(
        z.object({
          currency: z.enum(["CNY", "USD"]),
          total: z.string(),
          granted: z.string(),
          toppedUp: z.string(),
        }),
      ),
    })
    .optional(),
  balanceError: z.string().optional(),
  modelError: z.string().optional(),
  unavailableReason: z.string().optional(),
});
export type ProviderInfo = z.infer<typeof ProviderInfoSchema>;

export const SetApiKeyInputSchema = z.object({
  providerId: z.string().min(1),
  apiKey: z.string().trim().min(1),
  verify: z.boolean().optional(),
});
export type SetApiKeyInput = z.infer<typeof SetApiKeyInputSchema>;

export const GatewayPresetDtoSchema = z.object({
  presetId: GatewayPresetIdSchema,
  name: z.string(),
  description: z.string(),
  defaultBaseUrl: z.string(),
  protocols: z.array(GatewayProtocolSchema),
  defaultProtocol: GatewayProtocolSchema,
  authMode: z.enum(["optional", "required"]),
  apiKeyPlaceholder: z.string(),
  modelIdHint: z.string().optional(),
  docsUrl: z.string().optional(),
});
export type GatewayPresetDto = z.infer<typeof GatewayPresetDtoSchema>;

export const ProbeGatewayInputSchema = z.object({
  providerId: z.string().optional(),
  presetId: GatewayPresetIdSchema,
  baseUrl: z.string().trim().min(1).max(512),
  protocol: GatewayProtocolSchema,
  modelsUrl: z.string().trim().max(512).optional(),
  allowInsecureHttp: z.boolean().optional(),
  apiKey: z.string().max(4096).optional(),
  keepApiKey: z.boolean().optional(),
});
export type ProbeGatewayInput = z.infer<typeof ProbeGatewayInputSchema>;

export const SaveGatewayInputSchema = ProbeGatewayInputSchema.extend({
  name: z.string().trim().min(1).max(80),
  manualModels: z.string().max(20_000).optional(),
  verify: z.boolean().optional(),
});
export type SaveGatewayInput = z.infer<typeof SaveGatewayInputSchema>;

export const GatewayProbeResultSchema = z.object({
  ok: z.literal(true),
  modelCount: z.number().int().nonnegative(),
  sampleModels: z.array(z.string()),
  probeModelsUrl: z.string(),
});
export type GatewayProbeResult = z.infer<typeof GatewayProbeResultSchema>;

export type SendDispatch = "started" | "steered" | "queued" | "interrupt_requested" | "duplicate";

export interface SendResult {
  accepted: boolean;
  dispatch: SendDispatch;
  queuedItemId?: string;
}

export type WithdrawQueuedOutcome = "withdrawn" | "already_started" | "not_found";

export interface WithdrawQueuedResult {
  ok: boolean;
  outcome: WithdrawQueuedOutcome;
  item?: QueuedMessage;
}

export type UpdateQueuedOutcome = "updated" | "already_started" | "not_found";

export interface UpdateQueuedResult {
  ok: boolean;
  outcome: UpdateQueuedOutcome;
  item?: QueuedMessage;
}

export type ReorderQueuedOutcome = "reordered" | "already_started" | "not_found";

export interface ReorderQueuedResult {
  ok: boolean;
  outcome: ReorderQueuedOutcome;
}

export type RemoveQueuedOutcome = "removed" | "already_started" | "not_found";

export interface RemoveQueuedResult {
  ok: boolean;
  outcome: RemoveQueuedOutcome;
}

export interface ForkSessionResult {
  sessionId: string;
  session: SessionSummary;
  prefillText?: string;
  warning?: string;
}

export interface ActionResult {
  ok: boolean;
  dispatch?: "resolved" | SendDispatch;
}

export interface UiActionPayload {
  id: string;
  actionType: string;
  label?: string;
  params?: Record<string, unknown>;
  formState?: Record<string, unknown>;
}
