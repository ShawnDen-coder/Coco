import { desc } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { DEFAULT_STALE_AFTER_MS } from "../../../constants.js";
import type {
  DatasetSyncStatus,
  FindingSeverity,
  FindingStatus,
} from "../../../types/primitives.js";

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
  (table) => [index("idx_dataset_snapshots_ds").on(table.datasetId, desc(table.createdAt))],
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
  (table) => [
    index("idx_findings_status_sev").on(table.status, table.severity, desc(table.updatedAt)),
  ],
);
