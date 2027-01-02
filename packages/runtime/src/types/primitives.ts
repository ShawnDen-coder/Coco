import { z } from "zod";

/**
 * Pure foundational value types and Zod schemas shared across L1 connectors,
 * L2 domain kernel modules, and L0 RPC schemas.
 *
 * Boundary rule: this directory must only depend on `zod` (no Node, transport,
 * connector, or domain runtime imports).
 */

export const RiskLevelSchema = z.enum(["read", "draft_write", "prod_write", "destructive"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const CredentialModeSchema = z.enum(["server_secret", "local_keyring", "delegated_user"]);
export type CredentialMode = z.infer<typeof CredentialModeSchema>;

export const RoleSchema = z.enum(["viewer", "operator", "approver", "admin"]);
export type Role = z.infer<typeof RoleSchema>;

export type CanonicalUri = `${string}:${string}:${string}/${string}`;

export const DiffEntrySchema = z.object({
  targetUri: z.string(),
  field: z.string(),
  before: z.unknown(),
  after: z.unknown(),
});
export interface DiffEntry {
  targetUri: CanonicalUri;
  field: string;
  before: unknown;
  after: unknown;
}

export const StepOutcomeSchema = z.enum(["confirmed", "rejected", "unknown"]);
export type StepOutcome = z.infer<typeof StepOutcomeSchema>;

export const ApprovalDecisionSchema = z.enum(["approve", "deny"]);
export type ApprovalDecisionChoice = z.infer<typeof ApprovalDecisionSchema>;

export const ConnectorHealthStateSchema = z.enum([
  "healthy",
  "degraded_rate_limit",
  "degraded_auth_required",
  "circuit_open",
  "unavailable_in_mode",
]);
export type ConnectorHealthState = z.infer<typeof ConnectorHealthStateSchema>;

export const ConnectorHealthSchema = z.object({
  system: z.string(),
  state: ConnectorHealthStateSchema,
  lastError: z.string().optional(),
  updatedAt: z.string(),
});
export type ConnectorHealth = z.infer<typeof ConnectorHealthSchema>;

export const DatasetSyncStatusSchema = z.enum(["never", "ok", "rejected"]);
export type DatasetSyncStatus = z.infer<typeof DatasetSyncStatusSchema>;

export const ScheduleTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("manual") }),
  z.object({ type: z.literal("once"), runAt: z.string() }),
  z.object({ type: z.literal("interval"), everyMs: z.number() }),
  z.object({ type: z.literal("cron"), expr: z.string(), timezone: z.string() }),
]);
export type ScheduleTrigger = z.infer<typeof ScheduleTriggerSchema>;

export const ScheduleTargetModeSchema = z.enum(["new_session", "existing_session"]);
export type ScheduleTargetMode = z.infer<typeof ScheduleTargetModeSchema>;

export const ScheduledModelSchema = z.object({
  connectionId: z.string().optional(),
  provider: z.string().min(1),
  modelId: z.string().min(1),
  thinkingLevel: z.string().optional(),
});
export type ScheduledModel = z.infer<typeof ScheduledModelSchema>;

export const ScheduleDraftSchema = z.object({
  mode: z.enum(["create", "update"]),
  jobId: z.string().optional(),
  title: z.string(),
  prompt: z.string(),
  model: ScheduledModelSchema.nullable().optional(),
  targetMode: ScheduleTargetModeSchema,
  targetSessionId: z.string().nullable().optional(),
  trigger: ScheduleTriggerSchema,
  enabled: z.boolean().optional(),
});
export type ScheduleDraft = z.infer<typeof ScheduleDraftSchema>;

export const MisfirePolicySchema = z.enum(["skip", "coalesce", "catch_up"]);
export type MisfirePolicy = z.infer<typeof MisfirePolicySchema>;

export const JobRunStatusSchema = z.enum([
  "pending",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "aborted",
  "interrupted_unknown",
]);
export type JobRunStatus = z.infer<typeof JobRunStatusSchema>;

export const PersistentApprovalKindSchema = z.enum([
  "tool_call",
  "operation",
  "extension_change",
  "schedule_change",
  "business_gate",
]);
export type PersistentApprovalKind = z.infer<typeof PersistentApprovalKindSchema>;

export const PersistentApprovalStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "expired",
  "superseded",
]);
export type PersistentApprovalStatus = z.infer<typeof PersistentApprovalStatusSchema>;

export const ChangeSetStatusSchema = z.enum([
  "draft",
  "waiting_approval",
  "running",
  "completed",
  "partial_failed",
  "blocked_unknown",
  "cancelled",
]);
export type ChangeSetStatus = z.infer<typeof ChangeSetStatusSchema>;

export const ChangeSetStepOutcomeSchema = z.enum([
  "not_attempted",
  "in_flight",
  "confirmed",
  "rejected",
  "unknown",
]);
export type ChangeSetStepOutcome = z.infer<typeof ChangeSetStepOutcomeSchema>;

export const FindingSeveritySchema = z.enum(["info", "warning", "critical"]);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

export const FindingStatusSchema = z.enum(["open", "ack", "resolved", "ignored"]);
export type FindingStatus = z.infer<typeof FindingStatusSchema>;

export const ExtensionStatusSchema = z.enum(["draft", "validated", "active", "disabled"]);
export type ExtensionStatus = z.infer<typeof ExtensionStatusSchema>;

export const ExtensionScopeSchema = z.enum(["personal", "project", "team"]);
export type ExtensionScope = z.infer<typeof ExtensionScopeSchema>;

export const UiActionStatusSchema = z.enum([
  "pending",
  "needs_approval",
  "in_flight",
  "applied",
  "rejected",
  "conflict",
  "failed",
  "unknown",
]);
export type UiActionStatus = z.infer<typeof UiActionStatusSchema>;

export const ToolUiViewSchema = z.enum([
  "table",
  "record",
  "chart",
  "form",
  "diff",
  "recovery",
  "auth",
]);
export type ToolUiView = z.infer<typeof ToolUiViewSchema>;

export const ToolUiColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
});
export type ToolUiColumn = z.infer<typeof ToolUiColumnSchema>;

export const PlanStepStatusSchema = z.enum(["pending", "in_progress", "done", "skipped", "failed"]);
export type PlanStepStatus = z.infer<typeof PlanStepStatusSchema>;

export const PlanStepSchema = z.object({
  title: z.string().trim().min(1).max(200),
  status: PlanStepStatusSchema,
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

/**
 * Declarative rendering hint attached to structured CLI/plugin tool results so
 * Coco's UI can deterministically render authoritative views from `dataRef` without
 * forcing the LLM to re-type large JSON payloads.
 */
export const ToolUiHintSchema = z.object({
  answerWidgets: z
    .array(z.string().regex(/^[A-Z][a-zA-Z0-9]{0,63}$/))
    .max(8)
    .optional(),
  ownerId: z.string().max(120).optional(),
  view: ToolUiViewSchema,
  pinned: z.boolean().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  system: z.string().optional(),
  command: z.string().optional(),
  operationId: z.string().optional(),
  targetUri: z.string().optional(),
  preimageHash: z.string().optional(),
  entityRefField: z.string().optional(),
  statusField: z.string().optional(),
  labelField: z.string().optional(),
  valueFields: z.array(z.string()).optional(),
  unit: z.string().optional(),
  columns: z.array(ToolUiColumnSchema).optional(),
  columnFormats: z
    .record(
      z.string(),
      z.union([
        z.enum(["person", "workMinutes"]),
        z
          .object({
            type: z.literal("duration"),
            minutesPerWorkday: z.number().positive().finite().optional(),
          })
          .strict(),
      ]),
    )
    .optional(),
  recoveryCommand: z.array(z.string()).optional(),
  retryReadParams: z.record(z.string(), z.unknown()).optional(),
});
export type ToolUiHint = z.infer<typeof ToolUiHintSchema>;
