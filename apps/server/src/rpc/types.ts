import { z } from "zod";

export const ClientCapabilitiesSchema = z.object({
  genui: z.enum(["openui", "none"]).default("none"),
});
export type ClientCapabilities = z.infer<typeof ClientCapabilitiesSchema>;

export const SessionStatusSchema = z.enum(["idle", "running", "waiting_approval"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const ThinkingLevelSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh"]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const ModelInfoSchema = z.object({
  provider: z.string(),
  modelId: z.string(),
  label: z.string(),
  configured: z.boolean(),
  supportsThinking: z.boolean(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const ActiveModelSchema = z.object({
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
  outcome: z.enum(["confirmed", "rejected", "unknown"]).optional(),
  recoveryHint: z.string().optional(),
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

export const ChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  thinking: z.string().optional(),
  toolCalls: z.array(ToolCallViewSchema).optional(),
  uiAction: UiActionMetaSchema.optional(),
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

export const QueuedMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  mode: z.enum(["steer", "follow_up"]),
  paused: z.boolean(),
  createdAt: z.string(),
  uiAction: UiActionMetaSchema.optional(),
});
export type QueuedMessage = z.infer<typeof QueuedMessageSchema>;

export const SessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  customTitle: z.string().optional(),
  groupId: z.string().optional(),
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
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const PrincipalSummarySchema = z.object({
  actorId: z.string(),
  displayName: z.string(),
  roles: z.array(z.enum(["viewer", "operator", "approver", "admin"])),
  authMode: z.enum(["local", "team"]),
});
export type PrincipalSummary = z.infer<typeof PrincipalSummarySchema>;

export const ConnectorHealthSchema = z.object({
  system: z.string(),
  state: z.enum([
    "healthy",
    "degraded_rate_limit",
    "degraded_auth_required",
    "circuit_open",
    "unavailable_in_mode",
  ]),
  lastError: z.string().optional(),
  updatedAt: z.string(),
});

export const DatasetSummarySchema = z.object({
  datasetId: z.string(),
  ownerExtensionId: z.string().nullable(),
  schemaVersion: z.number(),
  currentSnapshotId: z.string().nullable(),
  staleAfterMs: z.number(),
  lastSyncedAt: z.string().nullable(),
  lastSyncStatus: z.enum(["never", "ok", "rejected"]),
  lastError: z.string().nullable(),
  isStale: z.boolean(),
  rowCount: z.number().nullable(),
  updatedAt: z.string(),
});

export const DatasetRowsPageSchema = z.object({
  datasetId: z.string(),
  snapshotId: z.string().nullable(),
  totalRows: z.number(),
  offset: z.number(),
  limit: z.number(),
  isStale: z.boolean(),
  lastSyncedAt: z.string().nullable(),
  lastSyncStatus: z.enum(["never", "ok", "rejected"]),
  lastError: z.string().nullable(),
  rows: z.array(z.record(z.string(), z.unknown())),
});

export const ScheduleTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("manual") }),
  z.object({ type: z.literal("once"), runAt: z.string() }),
  z.object({ type: z.literal("interval"), everyMs: z.number() }),
  z.object({ type: z.literal("cron"), expr: z.string(), timezone: z.string() }),
]);

export const MisfirePolicySchema = z.enum(["skip", "coalesce", "catch_up"]);

export const JobSummarySchema = z.object({
  jobId: z.string(),
  operationId: z.string(),
  extensionId: z.string().nullable(),
  ownerActorId: z.string(),
  grantId: z.string().nullable(),
  trigger: ScheduleTriggerSchema,
  misfirePolicy: MisfirePolicySchema,
  enabled: z.boolean(),
  staleAfterMs: z.number(),
  nextRunAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  consecutiveFailures: z.number(),
  isStale: z.boolean(),
  updatedAt: z.string(),
});

export const JobRunSummarySchema = z.object({
  runId: z.string(),
  jobId: z.string(),
  scheduledFor: z.string(),
  triggerSource: z.enum(["schedule", "manual"]),
  status: z.enum([
    "pending",
    "running",
    "waiting_approval",
    "succeeded",
    "failed",
    "aborted",
    "interrupted_unknown",
  ]),
  leaseOwner: z.string().nullable(),
  leaseExpiresAt: z.string().nullable(),
  fencingToken: z.number(),
  errorMessage: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export type ConnectorHealthDto = z.infer<typeof ConnectorHealthSchema>;
export type DatasetSummaryDto = z.infer<typeof DatasetSummarySchema>;
export type DatasetRowsPageDto = z.infer<typeof DatasetRowsPageSchema>;
export type JobSummaryDto = z.infer<typeof JobSummarySchema>;
export type JobRunSummaryDto = z.infer<typeof JobRunSummarySchema>;

export const RiskLevelSchema = z.enum(["read", "draft_write", "prod_write", "destructive"]);

export const PersistentApprovalDtoSchema = z.object({
  approvalId: z.string(),
  kind: z.enum(["tool_call", "operation", "extension_change", "schedule_change", "business_gate"]),
  status: z.enum(["pending", "approved", "denied", "expired", "superseded"]),
  requesterActorId: z.string(),
  ownerActorId: z.string().nullable(),
  targetScope: z.string(),
  sessionId: z.string().nullable(),
  jobRunId: z.string().nullable(),
  changesetId: z.string().nullable(),
  entityUris: z.array(z.string()),
  riskLevel: RiskLevelSchema,
  canonicalArgsHash: z.string(),
  preimageHash: z.string().nullable(),
  serverComputedDiff: z.array(
    z.object({
      targetUri: z.string(),
      field: z.string(),
      before: z.unknown(),
      after: z.unknown(),
    }),
  ),
  requiredRole: z.enum(["viewer", "operator", "approver", "admin"]),
  title: z.string().nullable(),
  message: z.string().nullable(),
  expiresAt: z.string(),
  decidedByActorId: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionReason: z.string().nullable(),
  createdAt: z.string(),
});

export const StandingGrantDtoSchema = z.object({
  grantId: z.string(),
  ownerActorId: z.string(),
  allowedOperationIds: z.array(z.string()),
  allowedScopes: z.array(z.string()),
  maxRiskLevel: z.enum(["read", "draft_write"]),
  maxAffectedRows: z.number(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const ChangeSetStepDtoSchema = z.object({
  changesetId: z.string(),
  stepId: z.string(),
  dependsOn: z.array(z.string()),
  operationId: z.string(),
  targetUri: z.string(),
  idempotencyKey: z.string(),
  canonicalArgsHash: z.string(),
  expectedPreimageHash: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  outcome: z.enum(["not_attempted", "in_flight", "confirmed", "rejected", "unknown"]),
  recoveryHint: z.string().nullable(),
  errorMessage: z.string().nullable(),
  updatedAt: z.string(),
});

export const ChangeSetDtoSchema = z.object({
  changesetId: z.string(),
  operationId: z.string(),
  requesterActorId: z.string(),
  ownerActorId: z.string().nullable(),
  targetScope: z.string(),
  status: z.enum([
    "draft",
    "waiting_approval",
    "running",
    "completed",
    "partial_failed",
    "blocked_unknown",
    "cancelled",
  ]),
  preimageHash: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  steps: z.array(ChangeSetStepDtoSchema),
});

export const FindingDtoSchema = z.object({
  findingId: z.string(),
  extensionId: z.string(),
  checkId: z.string(),
  entityUri: z.string().nullable(),
  severity: z.enum(["info", "warning", "critical"]),
  status: z.enum(["open", "ack", "resolved", "ignored"]),
  summary: z.string(),
  dedupeKey: z.string(),
  jobRunId: z.string().nullable(),
  detail: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ExtensionRevisionDtoSchema = z.object({
  extensionId: z.string(),
  version: z.number(),
  status: z.enum(["draft", "validated", "active", "disabled"]),
  scope: z.enum(["personal", "project", "team"]),
  ownerActorId: z.string(),
  manifest: z.record(z.string(), z.unknown()),
  checksum: z.string(),
  validationErrors: z.array(z.string()),
  synthesizedRiskLevels: z.record(z.string(), RiskLevelSchema),
  createdAt: z.string(),
});

export const DataSnapshotPageDtoSchema = z.object({
  dataRef: z.string(),
  totalRows: z.number().nullable(),
  offset: z.number(),
  limit: z.number(),
  hasMore: z.boolean(),
  data: z.unknown(),
});

export const UiActionStateDtoSchema = z.object({
  sessionId: z.string(),
  actionId: z.string(),
  actionType: z.string(),
  status: z.enum(["pending", "applied", "failed"]),
  result: z.unknown(),
  updatedAt: z.string(),
});

export type PersistentApprovalDto = z.infer<typeof PersistentApprovalDtoSchema>;
export type StandingGrantDto = z.infer<typeof StandingGrantDtoSchema>;
export type ChangeSetDto = z.infer<typeof ChangeSetDtoSchema>;
export type FindingDto = z.infer<typeof FindingDtoSchema>;
export type ExtensionRevisionDto = z.infer<typeof ExtensionRevisionDtoSchema>;
export type DataSnapshotPageDto = z.infer<typeof DataSnapshotPageDtoSchema>;
export type UiActionStateDto = z.infer<typeof UiActionStateDtoSchema>;

export const CocoSnapshotSchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  status: SessionStatusSchema,
  messages: z.array(ChatMessageSchema),
  activeTurnId: z.string().optional(),
  activeTurnText: z.string(),
  activeTurnThinking: z.string(),
  activeTools: z.array(ToolCallViewSchema),
  pendingApprovals: z.array(ApprovalRecordSchema),
  queuedMessages: z.array(QueuedMessageSchema).default([]),
  startingSince: z.string().optional(),
  lastTurnFailure: TurnFailureSchema.optional(),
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
    type: z.literal("model_changed"),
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
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);
export type CocoEvent = z.infer<typeof CocoEventSchema>;

export const AttachmentRefSchema = z.object({
  attachmentId: z.string(),
  name: z.string(),
  path: z.string(),
  mimeType: z.string(),
  size: z.number(),
});
export type AttachmentRef = z.infer<typeof AttachmentRefSchema>;

export const SendInputSchema = z.object({
  sessionId: z.string().min(1).optional(),
  text: z.string().trim().min(1),
  attachments: z.array(AttachmentRefSchema).optional(),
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
      decision: z.enum(["approve", "deny"]),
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
  provider: z.literal("deepseek"),
  modelId: z.string().min(1),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type SelectModelInput = z.infer<typeof SelectModelInputSchema>;

export const CreateSessionInputSchema = z.object({
  title: z.string().trim().max(120).optional(),
  groupId: z.string().trim().max(64).optional(),
});
export type CreateSessionInput = z.infer<typeof CreateSessionInputSchema>;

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

export const ProviderInfoSchema = z.object({
  providerId: z.literal("deepseek"),
  name: z.string(),
  configured: z.boolean(),
  modelCount: z.number(),
});
export type ProviderInfo = z.infer<typeof ProviderInfoSchema>;

export const SetApiKeyInputSchema = z.object({
  providerId: z.literal("deepseek"),
  apiKey: z.string().trim().min(1),
});
export type SetApiKeyInput = z.infer<typeof SetApiKeyInputSchema>;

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
