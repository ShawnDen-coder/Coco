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
  lastError: z.string().optional(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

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
  activeModel: ActiveModelSchema.nullable(),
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
  mode: z.enum(["auto", "steer", "follow_up"]).default("auto"),
  capabilities: ClientCapabilitiesSchema.default({ genui: "none" }),
  clientRequestId: z.string().max(128).optional(),
});
export type SendInput = z.infer<typeof SendInputSchema>;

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

export type SendDispatch = "started" | "steered" | "queued" | "duplicate";

export interface SendResult {
  accepted: boolean;
  dispatch: SendDispatch;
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
