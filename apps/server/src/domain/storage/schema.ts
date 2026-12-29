import { index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { DEFAULT_STALE_AFTER_MS } from "../../constants.js";
import type {
  ChangeSetStatus,
  ChangeSetStepOutcome,
  DatasetSyncStatus,
  ExtensionScope,
  ExtensionStatus,
  FindingSeverity,
  FindingStatus,
  JobRunStatus,
  MisfirePolicy,
  PersistentApprovalKind,
  PersistentApprovalStatus,
  RiskLevel,
  Role,
  UiActionStatus,
} from "../../types/primitives.js";
import type { AuditOutcome } from "../audit.js";

/**
 * Canonical Drizzle ORM schema mirroring `migrations.ts` 1:1.
 * Keep column types portable (`text` / `integer`) for future Postgres compatibility.
 */

export const schemaMigrations = sqliteTable("schema_migrations", {
  version: integer("version").primaryKey(),
  name: text("name").notNull(),
  appliedAt: text("applied_at").notNull(),
});

export const serverState = sqliteTable("server_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sessionMeta = sqliteTable(
  "session_meta",
  {
    sessionId: text("session_id").primaryKey(),
    ownerActorId: text("owner_actor_id"),
    entityUri: text("entity_uri"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    unread: integer("unread", { mode: "boolean" }).notNull().default(false),
    groupId: text("group_id"),
    inFlightTurnJson: text("in_flight_turn_json"),
    lastTurnFailureJson: text("last_turn_failure_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_session_meta_entity").on(table.entityUri)],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    auditId: text("audit_id").primaryKey(),
    ts: text("ts").notNull(),
    actorId: text("actor_id").notNull(),
    ownerActorId: text("owner_actor_id"),
    grantId: text("grant_id"),
    action: text("action").notNull(),
    targetUri: text("target_uri"),
    outcome: text("outcome").$type<AuditOutcome>().notNull(),
    detailJson: text("detail_json"),
    sessionId: text("session_id"),
    toolCallId: text("tool_call_id"),
    changesetId: text("changeset_id"),
    approvalId: text("approval_id"),
    cliName: text("cli_name"),
    cliVersion: text("cli_version"),
    commandPath: text("command_path"),
    mode: text("mode"),
    exitCode: integer("exit_code"),
    durationMs: integer("duration_ms"),
    dataRef: text("data_ref"),
  },
  (table) => [
    index("idx_audit_logs_ts").on(table.ts),
    index("idx_audit_logs_actor").on(table.actorId, table.ts),
    index("idx_audit_logs_session").on(table.sessionId, table.ts),
    index("idx_audit_logs_cli").on(table.cliName, table.ts),
  ],
);

export const entityLinks = sqliteTable(
  "entity_links",
  {
    leftUri: text("left_uri").notNull(),
    rightUri: text("right_uri").notNull(),
    relation: text("relation").notNull(),
    extensionId: text("extension_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.leftUri, table.rightUri, table.relation] }),
    index("idx_entity_links_left").on(table.leftUri),
    index("idx_entity_links_right").on(table.rightUri),
  ],
);

export const datasets = sqliteTable("datasets", {
  datasetId: text("dataset_id").primaryKey(),
  ownerExtensionId: text("owner_extension_id"),
  schemaVersion: integer("schema_version").notNull().default(1),
  currentSnapshotId: text("current_snapshot_id"),
  staleAfterMs: integer("stale_after_ms").notNull().default(DEFAULT_STALE_AFTER_MS),
  lastSyncedAt: text("last_synced_at"),
  lastSyncStatus: text("last_sync_status").$type<DatasetSyncStatus>().notNull().default("never"),
  lastError: text("last_error"),
  updatedAt: text("updated_at").notNull(),
});

export const datasetSnapshots = sqliteTable(
  "dataset_snapshots",
  {
    snapshotId: text("snapshot_id").primaryKey(),
    datasetId: text("dataset_id")
      .notNull()
      .references(() => datasets.datasetId, { onDelete: "cascade" }),
    rowCount: integer("row_count").notNull(),
    checksum: text("checksum").notNull(),
    status: text("status").notNull(),
    qualityReportJson: text("quality_report_json"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_dataset_snapshots_ds").on(table.datasetId, table.createdAt)],
);

export const datasetPayloads = sqliteTable("dataset_payloads", {
  snapshotId: text("snapshot_id")
    .primaryKey()
    .references(() => datasetSnapshots.snapshotId, { onDelete: "cascade" }),
  rowsJson: text("rows_json").notNull(),
  byteSize: integer("byte_size").notNull(),
});

export const syncCursors = sqliteTable(
  "sync_cursors",
  {
    datasetId: text("dataset_id")
      .notNull()
      .references(() => datasets.datasetId, { onDelete: "cascade" }),
    sourceSystem: text("source_system").notNull(),
    sourceScope: text("source_scope").notNull(),
    cursorValue: text("cursor_value").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.datasetId, table.sourceSystem, table.sourceScope] })],
);

export const jobs = sqliteTable("jobs", {
  jobId: text("job_id").primaryKey(),
  operationId: text("operation_id").notNull(),
  extensionId: text("extension_id"),
  ownerActorId: text("owner_actor_id").notNull(),
  grantId: text("grant_id"),
  triggerJson: text("trigger_json").notNull(),
  misfirePolicy: text("misfire_policy").$type<MisfirePolicy>().notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  staleAfterMs: integer("stale_after_ms").notNull().default(DEFAULT_STALE_AFTER_MS),
  nextRunAt: text("next_run_at"),
  lastSuccessAt: text("last_success_at"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const jobRuns = sqliteTable(
  "job_runs",
  {
    runId: text("run_id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.jobId, { onDelete: "cascade" }),
    scheduledFor: text("scheduled_for").notNull(),
    triggerSource: text("trigger_source").$type<"schedule" | "manual">().notNull(),
    status: text("status").$type<JobRunStatus>().notNull(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: text("lease_expires_at"),
    fencingToken: integer("fencing_token").notNull().default(0),
    errorMessage: text("error_message"),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [
    unique().on(table.jobId, table.scheduledFor),
    index("idx_job_runs_job_started").on(table.jobId, table.startedAt),
    index("idx_job_runs_status_lease").on(table.status, table.leaseExpiresAt),
  ],
);

export const standingGrants = sqliteTable("standing_grants", {
  grantId: text("grant_id").primaryKey(),
  ownerActorId: text("owner_actor_id").notNull(),
  allowedOperationsJson: text("allowed_operations_json").notNull(),
  allowedScopesJson: text("allowed_scopes_json").notNull(),
  maxRiskLevel: text("max_risk_level").$type<"read" | "draft_write">().notNull(),
  maxAffectedRows: integer("max_affected_rows").notNull(),
  expiresAt: text("expires_at").notNull(),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

export const approvals = sqliteTable(
  "approvals",
  {
    approvalId: text("approval_id").primaryKey(),
    kind: text("kind").$type<PersistentApprovalKind>().notNull(),
    status: text("status").$type<PersistentApprovalStatus>().notNull(),
    requesterActorId: text("requester_actor_id").notNull(),
    ownerActorId: text("owner_actor_id"),
    targetScope: text("target_scope").notNull(),
    sessionId: text("session_id"),
    jobRunId: text("job_run_id"),
    changesetId: text("changeset_id"),
    entityUrisJson: text("entity_uris_json").notNull(),
    riskLevel: text("risk_level").$type<RiskLevel>().notNull(),
    canonicalArgsHash: text("canonical_args_hash").notNull(),
    preimageHash: text("preimage_hash"),
    diffJson: text("diff_json").notNull(),
    requiredRole: text("required_role").$type<Role>().notNull(),
    title: text("title"),
    message: text("message"),
    expiresAt: text("expires_at").notNull(),
    decidedByActorId: text("decided_by_actor_id"),
    decidedAt: text("decided_at"),
    decisionReason: text("decision_reason"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_approvals_status_expires").on(table.status, table.expiresAt),
    index("idx_approvals_scope").on(table.targetScope, table.createdAt),
  ],
);

export const changesets = sqliteTable("changesets", {
  changesetId: text("changeset_id").primaryKey(),
  operationId: text("operation_id").notNull(),
  requesterActorId: text("requester_actor_id").notNull(),
  ownerActorId: text("owner_actor_id"),
  targetScope: text("target_scope").notNull(),
  status: text("status").$type<ChangeSetStatus>().notNull(),
  preimageHash: text("preimage_hash"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const changesetSteps = sqliteTable(
  "changeset_steps",
  {
    changesetId: text("changeset_id")
      .notNull()
      .references(() => changesets.changesetId, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    dependsOnJson: text("depends_on_json").notNull(),
    operationId: text("operation_id").notNull(),
    targetUri: text("target_uri").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    canonicalArgsHash: text("canonical_args_hash").notNull(),
    expectedPreimageHash: text("expected_preimage_hash"),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    outcome: text("outcome").$type<ChangeSetStepOutcome>().notNull(),
    recoveryHint: text("recovery_hint"),
    errorMessage: text("error_message"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.changesetId, table.stepId] }),
    index("idx_changeset_steps_outcome").on(table.outcome),
  ],
);

export const findings = sqliteTable(
  "findings",
  {
    findingId: text("finding_id").primaryKey(),
    extensionId: text("extension_id").notNull(),
    checkId: text("check_id").notNull(),
    entityUri: text("entity_uri"),
    severity: text("severity").$type<FindingSeverity>().notNull(),
    status: text("status").$type<FindingStatus>().notNull(),
    summary: text("summary").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    jobRunId: text("job_run_id"),
    detailJson: text("detail_json"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_findings_status_sev").on(table.status, table.severity, table.updatedAt)],
);

export const dataSnapshots = sqliteTable(
  "data_snapshots",
  {
    dataRef: text("data_ref").primaryKey(),
    sessionId: text("session_id"),
    toolCallId: text("tool_call_id"),
    payloadPath: text("payload_path").notNull(),
    byteSize: integer("byte_size").notNull(),
    rowCount: integer("row_count"),
    previewJson: text("preview_json"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_data_snapshots_expires").on(table.expiresAt)],
);

export const extensionRevisions = sqliteTable(
  "extension_revisions",
  {
    extensionId: text("extension_id").notNull(),
    version: integer("version").notNull(),
    status: text("status").$type<ExtensionStatus>().notNull(),
    scope: text("scope").$type<ExtensionScope>().notNull(),
    ownerActorId: text("owner_actor_id").notNull(),
    manifestJson: text("manifest_json").notNull(),
    checksum: text("checksum").notNull(),
    validationErrorsJson: text("validation_errors_json"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.extensionId, table.version] })],
);

export const uiActionStates = sqliteTable(
  "ui_action_states",
  {
    sessionId: text("session_id").notNull(),
    actionId: text("action_id").notNull(),
    actionType: text("action_type").notNull(),
    cardId: text("card_id"),
    operationId: text("operation_id"),
    requestHash: text("request_hash"),
    changesetId: text("changeset_id"),
    approvalId: text("approval_id"),
    entityUrisJson: text("entity_uris_json"),
    expectedPreimageHash: text("expected_preimage_hash"),
    status: text("status").$type<UiActionStatus>().notNull(),
    resultJson: text("result_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.actionId] })],
);

export const sessionContextReceipts = sqliteTable(
  "session_context_receipts",
  {
    receiptId: text("receipt_id").primaryKey(),
    sessionId: text("session_id").notNull(),
    actionId: text("action_id").notNull(),
    entityUri: text("entity_uri").notNull(),
    summary: text("summary").notNull(),
    outcome: text("outcome").notNull(),
    newPreimageHash: text("new_preimage_hash"),
    createdAt: text("created_at").notNull(),
    consumedAt: text("consumed_at"),
  },
  (table) => [
    index("idx_context_receipts_session").on(table.sessionId, table.consumedAt, table.createdAt),
  ],
);
