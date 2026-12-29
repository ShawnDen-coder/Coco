import { createHash, randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { DomainDb } from "./storage/db.js";

export const DEFAULT_MAX_SNAPSHOT_ROWS = 50_000;
export const DEFAULT_MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;

export interface QualityGateOptions {
  requiredFields?: string[];
  primaryKeyField?: string;
  allowEmpty?: boolean;
  /** Maximum permitted fractional drop vs previous active snapshot (e.g. 0.5 = reject >50% drop). */
  maxRowDropRatio?: number;
  validateRow?: (row: Record<string, unknown>, index: number) => string | null;
}

export interface QualityReport {
  ok: boolean;
  rowCount: number;
  previousRowCount: number | null;
  issues: string[];
}

export interface SyncCursorUpdate {
  sourceSystem: string;
  sourceScope: string;
  cursorValue: string;
}

export interface DatasetSummary {
  datasetId: string;
  ownerExtensionId: string | null;
  schemaVersion: number;
  currentSnapshotId: string | null;
  staleAfterMs: number;
  lastSyncedAt: string | null;
  lastSyncStatus: "never" | "ok" | "rejected";
  lastError: string | null;
  isStale: boolean;
  rowCount: number | null;
  updatedAt: string;
}

export interface PublishResult {
  published: boolean;
  snapshotId: string;
  rowCount: number;
  checksum: string;
  report: QualityReport;
}

export interface DatasetRowsPage {
  datasetId: string;
  snapshotId: string | null;
  totalRows: number;
  offset: number;
  limit: number;
  isStale: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: "never" | "ok" | "rejected";
  lastError: string | null;
  rows: Array<Record<string, unknown>>;
}

export interface DatasetStoreOptions {
  maxSnapshotRows?: number;
  maxSnapshotBytes?: number;
  now?: () => number;
}

export interface DatasetStore {
  registerDataset(input: {
    datasetId: string;
    ownerExtensionId?: string;
    schemaVersion?: number;
    staleAfterMs?: number;
  }): void;
  stageAndPublish(input: {
    datasetId: string;
    rows: Array<Record<string, unknown>>;
    quality?: QualityGateOptions;
    cursor?: SyncCursorUpdate;
  }): PublishResult;
  abortStaging(snapshotId: string, reason: string): boolean;
  recoverStaleStaging(): number;
  listDatasets(): DatasetSummary[];
  readActiveRows(datasetId: string, options?: { offset?: number; limit?: number }): DatasetRowsPage;
  getCursor(datasetId: string, sourceSystem: string, sourceScope: string): string | null;
}

interface DatasetRow {
  dataset_id: string;
  owner_extension_id: string | null;
  schema_version: number;
  current_snapshot_id: string | null;
  stale_after_ms: number;
  last_synced_at: string | null;
  last_sync_status: "never" | "ok" | "rejected";
  last_error: string | null;
  updated_at: string;
  active_row_count: number | null;
}

function evaluateQualityGate(
  rows: Array<Record<string, unknown>>,
  previousRowCount: number | null,
  quality?: QualityGateOptions,
): QualityReport {
  const issues: string[] = [];
  const allowEmpty = quality?.allowEmpty ?? false;

  if (rows.length === 0 && !allowEmpty) {
    issues.push("Batch is empty and allowEmpty is false");
  }

  if (
    previousRowCount !== null &&
    previousRowCount > 0 &&
    quality?.maxRowDropRatio !== undefined &&
    rows.length < previousRowCount * (1 - quality.maxRowDropRatio)
  ) {
    issues.push(
      `Row count dropped from ${previousRowCount} to ${rows.length} (exceeds maxRowDropRatio=${quality.maxRowDropRatio})`,
    );
  }

  const seenKeys = new Set<string>();
  const requiredFields = quality?.requiredFields ?? [];
  const pkField = quality?.primaryKeyField;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      issues.push(`Row ${i} is not a plain object`);
      if (issues.length >= 20) break;
      continue;
    }

    for (const field of requiredFields) {
      if (!(field in row) || row[field] === undefined || row[field] === null) {
        issues.push(`Row ${i} missing required field "${field}"`);
        if (issues.length >= 20) break;
      }
    }

    if (pkField) {
      const keyVal = row[pkField];
      if (keyVal === undefined || keyVal === null || String(keyVal).trim() === "") {
        issues.push(`Row ${i} missing primary key "${pkField}"`);
      } else {
        const keyStr = String(keyVal);
        if (seenKeys.has(keyStr)) {
          issues.push(`Duplicate primary key "${pkField}=${keyStr}" at row ${i}`);
        } else {
          seenKeys.add(keyStr);
        }
      }
    }

    if (quality?.validateRow) {
      const customIssue = quality.validateRow(row, i);
      if (customIssue) issues.push(`Row ${i}: ${customIssue}`);
    }

    if (issues.length >= 20) break;
  }

  return {
    ok: issues.length === 0,
    rowCount: rows.length,
    previousRowCount,
    issues,
  };
}

function computeIsStale(lastSyncedAt: string | null, staleAfterMs: number, nowMs: number): boolean {
  if (!lastSyncedAt) return true;
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > staleAfterMs;
}

/**
 * Atomic dataset snapshot store (`staging` -> quality gate -> short atomic swap).
 * Dashboards only read `current_snapshot_id`, so failed or empty upstream batches
 * never wipe out healthy historical views.
 */
export function createDatasetStore(
  domainDb: DomainDb,
  options: DatasetStoreOptions = {},
): DatasetStore {
  const maxRows = options.maxSnapshotRows ?? DEFAULT_MAX_SNAPSHOT_ROWS;
  const maxBytes = options.maxSnapshotBytes ?? DEFAULT_MAX_SNAPSHOT_BYTES;
  const now = options.now ?? (() => Date.now());

  const ensureDataset = (datasetId: string): DatasetRow => {
    const row = domainDb.db
      .prepare(
        `SELECT d.*, s.row_count AS active_row_count
         FROM datasets d
         LEFT JOIN dataset_snapshots s ON s.snapshot_id = d.current_snapshot_id
         WHERE d.dataset_id = ?`,
      )
      .get(datasetId) as DatasetRow | undefined;
    if (!row) {
      throw new AppError("NOT_FOUND", `Dataset not registered: ${datasetId}`);
    }
    return row;
  };

  return {
    registerDataset: (input) => {
      const id = input.datasetId.trim();
      if (!id) throw new AppError("BAD_REQUEST", "datasetId is required");
      const nowIso = new Date(now()).toISOString();
      domainDb.db
        .prepare(
          `INSERT INTO datasets (
            dataset_id, owner_extension_id, schema_version, stale_after_ms, updated_at
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(dataset_id) DO UPDATE SET
            owner_extension_id = excluded.owner_extension_id,
            schema_version = excluded.schema_version,
            stale_after_ms = excluded.stale_after_ms,
            updated_at = excluded.updated_at`,
        )
        .run(
          id,
          input.ownerExtensionId ?? null,
          input.schemaVersion ?? 1,
          input.staleAfterMs ?? 3_600_000,
          nowIso,
        );
    },

    stageAndPublish: ({ datasetId, rows, quality, cursor }) => {
      const ds = ensureDataset(datasetId);
      if (rows.length > maxRows) {
        throw new AppError(
          "BAD_REQUEST",
          `Dataset "${datasetId}" batch exceeds max rows (${rows.length} > ${maxRows})`,
        );
      }

      const rowsJson = JSON.stringify(rows);
      const byteSize = Buffer.byteLength(rowsJson, "utf8");
      if (byteSize > maxBytes) {
        throw new AppError(
          "BAD_REQUEST",
          `Dataset "${datasetId}" batch exceeds max bytes (${byteSize} > ${maxBytes})`,
        );
      }

      const checksum = createHash("sha256").update(rowsJson).digest("hex");
      const snapshotId = randomUUID();
      const createdAt = new Date(now()).toISOString();

      // Stage batch first so failures leave an auditable snapshot record.
      domainDb.runTransaction(() => {
        domainDb.db
          .prepare(
            `INSERT INTO dataset_snapshots (
              snapshot_id, dataset_id, row_count, checksum, status, created_at
            ) VALUES (?, ?, ?, ?, 'staging', ?)`,
          )
          .run(snapshotId, datasetId, rows.length, checksum, createdAt);
        domainDb.db
          .prepare(
            "INSERT INTO dataset_payloads (snapshot_id, rows_json, byte_size) VALUES (?, ?, ?)",
          )
          .run(snapshotId, rowsJson, byteSize);
      });

      const report = evaluateQualityGate(rows, ds.active_row_count, quality);

      if (!report.ok) {
        const reason = report.issues.join("; ");
        domainDb.runTransaction(() => {
          domainDb.db
            .prepare(
              `UPDATE dataset_snapshots
               SET status = 'rejected', quality_report_json = ?
               WHERE snapshot_id = ?`,
            )
            .run(JSON.stringify(report), snapshotId);
          domainDb.db.prepare("DELETE FROM dataset_payloads WHERE snapshot_id = ?").run(snapshotId);
          domainDb.db
            .prepare(
              `UPDATE datasets
               SET last_sync_status = 'rejected', last_error = ?, updated_at = ?
               WHERE dataset_id = ?`,
            )
            .run(reason, createdAt, datasetId);
        });
        return { published: false, snapshotId, rowCount: rows.length, checksum, report };
      }

      // Atomic short swap: supersede previous active snapshot, promote new snapshot, update cursor.
      domainDb.runTransaction(() => {
        if (ds.current_snapshot_id) {
          domainDb.db
            .prepare(
              `UPDATE dataset_snapshots
               SET status = 'superseded'
               WHERE snapshot_id = ? AND status = 'active'`,
            )
            .run(ds.current_snapshot_id);
        }
        domainDb.db
          .prepare(
            `UPDATE dataset_snapshots
             SET status = 'active', quality_report_json = ?
             WHERE snapshot_id = ?`,
          )
          .run(JSON.stringify(report), snapshotId);
        domainDb.db
          .prepare(
            `UPDATE datasets
             SET current_snapshot_id = ?,
                 last_synced_at = ?,
                 last_sync_status = 'ok',
                 last_error = NULL,
                 updated_at = ?
             WHERE dataset_id = ?`,
          )
          .run(snapshotId, createdAt, createdAt, datasetId);
        if (cursor) {
          domainDb.db
            .prepare(
              `INSERT INTO sync_cursors (
                dataset_id, source_system, source_scope, cursor_value, updated_at
              ) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(dataset_id, source_system, source_scope) DO UPDATE SET
                cursor_value = excluded.cursor_value,
                updated_at = excluded.updated_at`,
            )
            .run(datasetId, cursor.sourceSystem, cursor.sourceScope, cursor.cursorValue, createdAt);
        }
      });

      return { published: true, snapshotId, rowCount: rows.length, checksum, report };
    },

    abortStaging: (snapshotId, reason) => {
      return domainDb.runTransaction(() => {
        const res = domainDb.db
          .prepare(
            `UPDATE dataset_snapshots
             SET status = 'rejected', quality_report_json = ?
             WHERE snapshot_id = ? AND status = 'staging'`,
          )
          .run(JSON.stringify({ ok: false, issues: [reason] }), snapshotId);
        if (Number(res.changes) === 0) return false;
        domainDb.db.prepare("DELETE FROM dataset_payloads WHERE snapshot_id = ?").run(snapshotId);
        return true;
      });
    },

    recoverStaleStaging: () => {
      return domainDb.runTransaction(() => {
        const staleRows = domainDb.db
          .prepare("SELECT snapshot_id FROM dataset_snapshots WHERE status = 'staging'")
          .all() as Array<{ snapshot_id: string }>;
        for (const row of staleRows) {
          domainDb.db
            .prepare(
              `UPDATE dataset_snapshots
               SET status = 'rejected', quality_report_json = ?
               WHERE snapshot_id = ?`,
            )
            .run(
              JSON.stringify({ ok: false, issues: ["Aborted staging snapshot on restart"] }),
              row.snapshot_id,
            );
          domainDb.db
            .prepare("DELETE FROM dataset_payloads WHERE snapshot_id = ?")
            .run(row.snapshot_id);
        }
        return staleRows.length;
      });
    },

    listDatasets: () => {
      const nowMs = now();
      const rows = domainDb.db
        .prepare(
          `SELECT d.*, s.row_count AS active_row_count
           FROM datasets d
           LEFT JOIN dataset_snapshots s ON s.snapshot_id = d.current_snapshot_id
           ORDER BY d.dataset_id ASC`,
        )
        .all() as unknown as DatasetRow[];
      return rows.map((row) => ({
        datasetId: row.dataset_id,
        ownerExtensionId: row.owner_extension_id,
        schemaVersion: row.schema_version,
        currentSnapshotId: row.current_snapshot_id,
        staleAfterMs: row.stale_after_ms,
        lastSyncedAt: row.last_synced_at,
        lastSyncStatus: row.last_sync_status,
        lastError: row.last_error,
        isStale: computeIsStale(row.last_synced_at, row.stale_after_ms, nowMs),
        rowCount: row.active_row_count,
        updatedAt: row.updated_at,
      }));
    },

    readActiveRows: (datasetId, opts) => {
      const ds = ensureDataset(datasetId);
      const offset = Math.max(0, Math.trunc(opts?.offset ?? 0));
      const limit = Math.max(1, Math.min(Math.trunc(opts?.limit ?? 100), 500));
      const isStale = computeIsStale(ds.last_synced_at, ds.stale_after_ms, now());

      if (!ds.current_snapshot_id) {
        return {
          datasetId,
          snapshotId: null,
          totalRows: 0,
          offset,
          limit,
          isStale,
          lastSyncedAt: ds.last_synced_at,
          lastSyncStatus: ds.last_sync_status,
          lastError: ds.last_error,
          rows: [],
        };
      }

      const payload = domainDb.db
        .prepare("SELECT rows_json FROM dataset_payloads WHERE snapshot_id = ?")
        .get(ds.current_snapshot_id) as { rows_json: string } | undefined;
      const allRows = payload
        ? (JSON.parse(payload.rows_json) as Array<Record<string, unknown>>)
        : [];

      return {
        datasetId,
        snapshotId: ds.current_snapshot_id,
        totalRows: allRows.length,
        offset,
        limit,
        isStale,
        lastSyncedAt: ds.last_synced_at,
        lastSyncStatus: ds.last_sync_status,
        lastError: ds.last_error,
        rows: allRows.slice(offset, offset + limit),
      };
    },

    getCursor: (datasetId, sourceSystem, sourceScope) => {
      const row = domainDb.db
        .prepare(
          `SELECT cursor_value FROM sync_cursors
           WHERE dataset_id = ? AND source_system = ? AND source_scope = ?`,
        )
        .get(datasetId, sourceSystem, sourceScope) as { cursor_value: string } | undefined;
      return row?.cursor_value ?? null;
    },
  };
}
