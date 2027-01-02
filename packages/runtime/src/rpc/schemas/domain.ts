import { z } from "zod";
import {
  ChangeSetStatusSchema,
  ChangeSetStepOutcomeSchema,
  ConnectorHealthSchema,
  DatasetSyncStatusSchema,
  DiffEntrySchema,
  ExtensionScopeSchema,
  ExtensionStatusSchema,
  FindingSeveritySchema,
  FindingStatusSchema,
  JobRunStatusSchema,
  MisfirePolicySchema,
  PersistentApprovalKindSchema,
  PersistentApprovalStatusSchema,
  RiskLevelSchema,
  RoleSchema,
  ScheduledModelSchema,
  ScheduleTargetModeSchema,
  ScheduleTriggerSchema,
  UiActionStatusSchema,
} from "../../types/primitives.js";

export {
  ConnectorHealthSchema,
  MisfirePolicySchema,
  RiskLevelSchema,
  ScheduledModelSchema,
  ScheduleTargetModeSchema,
  ScheduleTriggerSchema,
};

export const DatasetSummarySchema = z.object({
  datasetId: z.string(),
  ownerExtensionId: z.string().nullable(),
  schemaVersion: z.number(),
  currentSnapshotId: z.string().nullable(),
  staleAfterMs: z.number(),
  lastSyncedAt: z.string().nullable(),
  lastSyncStatus: DatasetSyncStatusSchema,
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
  lastSyncStatus: DatasetSyncStatusSchema,
  lastError: z.string().nullable(),
  rows: z.array(z.record(z.string(), z.unknown())),
});

export const JobSummarySchema = z.object({
  jobId: z.string(),
  title: z.string(),
  prompt: z.string(),
  model: ScheduledModelSchema.nullable(),
  targetMode: ScheduleTargetModeSchema,
  targetSessionId: z.string().nullable(),
  ownerActorId: z.string(),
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
  sessionId: z.string().nullable(),
  scheduledFor: z.string(),
  triggerSource: z.enum(["schedule", "manual"]),
  status: JobRunStatusSchema,
  leaseOwner: z.string().nullable(),
  leaseExpiresAt: z.string().nullable(),
  fencingToken: z.number(),
  errorMessage: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const PersistentApprovalDtoSchema = z.object({
  approvalId: z.string(),
  kind: PersistentApprovalKindSchema,
  status: PersistentApprovalStatusSchema,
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
  serverComputedDiff: z.array(DiffEntrySchema),
  requiredRole: RoleSchema,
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
  outcome: ChangeSetStepOutcomeSchema,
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
  status: ChangeSetStatusSchema,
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
  severity: FindingSeveritySchema,
  status: FindingStatusSchema,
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
  status: ExtensionStatusSchema,
  scope: ExtensionScopeSchema,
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
  cardId: z.string().nullable().optional(),
  operationId: z.string().nullable().optional(),
  changesetId: z.string().nullable().optional(),
  approvalId: z.string().nullable().optional(),
  entityUris: z.array(z.string()).optional(),
  expectedPreimageHash: z.string().nullable().optional(),
  status: UiActionStatusSchema,
  result: z.unknown(),
  updatedAt: z.string(),
});

export const PluginSummaryDtoSchema = z.object({
  name: z.string(),
  version: z.string(),
  title: z.string(),
  operationCount: z.number(),
  connectorCount: z.number(),
  uiActionCount: z.number(),
  activatedAt: z.string(),
});

export const PluginIssueDtoSchema = z.object({
  name: z.string(),
  version: z.string(),
  reason: z.string(),
  message: z.string(),
});

export const InstalledPluginSummaryDtoSchema = z.object({
  name: z.string(),
  version: z.string(),
  title: z.string(),
  description: z.string(),
  dir: z.string(),
  enabled: z.boolean(),
  loaded: z.boolean(),
  activated: z.boolean(),
  hasServer: z.boolean(),
  hasWeb: z.boolean(),
  hasSkills: z.boolean(),
  checksum: z.string(),
  operationCount: z.number(),
  connectorCount: z.number(),
  uiActionCount: z.number(),
});

export const AvailablePluginSummaryDtoSchema = z.object({
  name: z.string(),
  version: z.string(),
  title: z.string(),
  description: z.string(),
  sourceDir: z.string(),
  hasServer: z.boolean(),
  hasWeb: z.boolean(),
  hasSkills: z.boolean(),
  installed: z.boolean(),
  enabled: z.boolean(),
  activated: z.boolean(),
});

export const WebPluginDescriptorDtoSchema = z.object({
  name: z.string(),
  version: z.string(),
  title: z.string(),
  entryUrl: z.string(),
});

export const PluginListDtoSchema = z.object({
  active: z.array(PluginSummaryDtoSchema),
  issues: z.array(PluginIssueDtoSchema),
  installed: z.array(InstalledPluginSummaryDtoSchema).default([]),
  available: z.array(AvailablePluginSummaryDtoSchema).default([]),
  webPlugins: z.array(WebPluginDescriptorDtoSchema).default([]),
  restartRequired: z.boolean().default(false),
});

export const AuditOutcomeSchema = z.enum(["ok", "denied", "error", "unknown"]);

export const AuditLogDtoSchema = z.object({
  auditId: z.string(),
  ts: z.string(),
  actorId: z.string(),
  ownerActorId: z.string().nullable(),
  grantId: z.string().nullable(),
  action: z.string(),
  targetUri: z.string().nullable(),
  outcome: AuditOutcomeSchema,
  detail: z.record(z.string(), z.unknown()).nullable(),
  sessionId: z.string().nullable(),
  toolCallId: z.string().nullable(),
  changesetId: z.string().nullable(),
  approvalId: z.string().nullable(),
  cliName: z.string().nullable(),
  cliVersion: z.string().nullable(),
  commandPath: z.string().nullable(),
  mode: z.string().nullable(),
  exitCode: z.number().nullable(),
  durationMs: z.number().nullable(),
  dataRef: z.string().nullable(),
});

export type AuditLogDto = z.infer<typeof AuditLogDtoSchema>;
export type ConnectorHealthDto = z.infer<typeof ConnectorHealthSchema>;
export type DatasetSummaryDto = z.infer<typeof DatasetSummarySchema>;
export type DatasetRowsPageDto = z.infer<typeof DatasetRowsPageSchema>;
export type ScheduledModelDto = z.infer<typeof ScheduledModelSchema>;
export type ScheduleTargetModeDto = z.infer<typeof ScheduleTargetModeSchema>;
export type JobSummaryDto = z.infer<typeof JobSummarySchema>;
export type JobRunSummaryDto = z.infer<typeof JobRunSummarySchema>;
export type PersistentApprovalDto = z.infer<typeof PersistentApprovalDtoSchema>;
export type StandingGrantDto = z.infer<typeof StandingGrantDtoSchema>;
export type ChangeSetDto = z.infer<typeof ChangeSetDtoSchema>;
export type FindingDto = z.infer<typeof FindingDtoSchema>;
export type ExtensionRevisionDto = z.infer<typeof ExtensionRevisionDtoSchema>;
export type DataSnapshotPageDto = z.infer<typeof DataSnapshotPageDtoSchema>;
export type UiActionStateDto = z.infer<typeof UiActionStateDtoSchema>;
export type PluginSummaryDto = z.infer<typeof PluginSummaryDtoSchema>;
export type PluginIssueDto = z.infer<typeof PluginIssueDtoSchema>;
export type InstalledPluginSummaryDto = z.infer<typeof InstalledPluginSummaryDtoSchema>;
export type AvailablePluginSummaryDto = z.infer<typeof AvailablePluginSummaryDtoSchema>;
export type WebPluginDescriptorDto = z.infer<typeof WebPluginDescriptorDtoSchema>;
export type PluginListDto = z.infer<typeof PluginListDtoSchema>;
