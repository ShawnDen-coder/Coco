import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
  DEFAULT_DATASET_MAX_BYTES,
  DEFAULT_DATASET_MAX_ROWS,
  DEFAULT_STALE_AFTER_MS,
} from "../constants.js";
import { AppError } from "../errors.js";
import type { DatasetSyncStatus } from "../types/primitives.js";
import { clampLimit, clampOffset, nowIso } from "../utils.js";
import { sha256Hex } from "./canonical.js";
import type { DomainDb } from "./storage/db.js";
import { datasetPayloads, datasetSnapshots, datasets, syncCursors } from "./storage/schema.js";

export const DEFAULT_MAX_SNAPSHOT_ROWS = DEFAULT_DATASET_MAX_ROWS;
export const DEFAULT_MAX_SNAPSHOT_BYTES = DEFAULT_DATASET_MAX_BYTES;

const MAX_QUALITY_ISSUES = 20;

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
  lastSyncStatus: DatasetSyncStatus;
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
  lastSyncStatus: DatasetSyncStatus;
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
      if (issues.length >= MAX_QUALITY_ISSUES) break;
      continue;
    }

    for (const field of requiredFields) {
      if (!(field in row) || row[field] === undefined || row[field] === null) {
        issues.push(`Row ${i} missing required field "${field}"`);
        if (issues.length >= MAX_QUALITY_ISSUES) break;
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

    if (issues.length >= MAX_QUALITY_ISSUES) break;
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

  const selectDatasetsWithRowCount = () =>
    domainDb.orm
      .select({
        datasetId: datasets.datasetId,
        ownerExtensionId: datasets.ownerExtensionId,
        schemaVersion: datasets.schemaVersion,
        currentSnapshotId: datasets.currentSnapshotId,
        staleAfterMs: datasets.staleAfterMs,
        lastSyncedAt: datasets.lastSyncedAt,
        lastSyncStatus: datasets.lastSyncStatus,
        lastError: datasets.lastError,
        updatedAt: datasets.updatedAt,
        activeRowCount: datasetSnapshots.rowCount,
      })
      .from(datasets)
      .leftJoin(datasetSnapshots, eq(datasetSnapshots.snapshotId, datasets.currentSnapshotId));

  const ensureDataset = (datasetId: string) => {
    const row = selectDatasetsWithRowCount().where(eq(datasets.datasetId, datasetId)).get();
    if (!row) {
      throw new AppError("NOT_FOUND", `Dataset not registered: ${datasetId}`);
    }
    return row;
  };

  return {
    registerDataset: (input) => {
      const id = input.datasetId.trim();
      if (!id) throw new AppError("BAD_REQUEST", "datasetId is required");
      const values = {
        datasetId: id,
        ownerExtensionId: input.ownerExtensionId ?? null,
        schemaVersion: input.schemaVersion ?? 1,
        staleAfterMs: input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
        updatedAt: nowIso(now),
      };
      domainDb.orm
        .insert(datasets)
        .values(values)
        .onConflictDoUpdate({
          target: datasets.datasetId,
          set: {
            ownerExtensionId: values.ownerExtensionId,
            schemaVersion: values.schemaVersion,
            staleAfterMs: values.staleAfterMs,
            updatedAt: values.updatedAt,
          },
        })
        .run();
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

      const checksum = sha256Hex(rowsJson);
      const snapshotId = randomUUID();
      const createdAt = nowIso(now);

      // Stage batch first so failures leave an auditable snapshot record.
      domainDb.runTransaction(() => {
        domainDb.orm
          .insert(datasetSnapshots)
          .values({
            snapshotId,
            datasetId,
            rowCount: rows.length,
            checksum,
            status: "staging",
            createdAt,
          })
          .run();
        domainDb.orm.insert(datasetPayloads).values({ snapshotId, rowsJson, byteSize }).run();
      });

      const report = evaluateQualityGate(rows, ds.activeRowCount, quality);

      if (!report.ok) {
        const reason = report.issues.join("; ");
        domainDb.runTransaction(() => {
          domainDb.orm
            .update(datasetSnapshots)
            .set({ status: "rejected", qualityReportJson: JSON.stringify(report) })
            .where(eq(datasetSnapshots.snapshotId, snapshotId))
            .run();
          domainDb.orm
            .delete(datasetPayloads)
            .where(eq(datasetPayloads.snapshotId, snapshotId))
            .run();
          domainDb.orm
            .update(datasets)
            .set({ lastSyncStatus: "rejected", lastError: reason, updatedAt: createdAt })
            .where(eq(datasets.datasetId, datasetId))
            .run();
        });
        return { published: false, snapshotId, rowCount: rows.length, checksum, report };
      }

      // Atomic short swap: supersede previous active snapshot, promote new snapshot, update cursor.
      domainDb.runTransaction(() => {
        if (ds.currentSnapshotId) {
          domainDb.orm
            .update(datasetSnapshots)
            .set({ status: "superseded" })
            .where(
              and(
                eq(datasetSnapshots.snapshotId, ds.currentSnapshotId),
                eq(datasetSnapshots.status, "active"),
              ),
            )
            .run();
        }
        domainDb.orm
          .update(datasetSnapshots)
          .set({ status: "active", qualityReportJson: JSON.stringify(report) })
          .where(eq(datasetSnapshots.snapshotId, snapshotId))
          .run();
        domainDb.orm
          .update(datasets)
          .set({
            currentSnapshotId: snapshotId,
            lastSyncedAt: createdAt,
            lastSyncStatus: "ok",
            lastError: null,
            updatedAt: createdAt,
          })
          .where(eq(datasets.datasetId, datasetId))
          .run();
        if (cursor) {
          domainDb.orm
            .insert(syncCursors)
            .values({
              datasetId,
              sourceSystem: cursor.sourceSystem,
              sourceScope: cursor.sourceScope,
              cursorValue: cursor.cursorValue,
              updatedAt: createdAt,
            })
            .onConflictDoUpdate({
              target: [syncCursors.datasetId, syncCursors.sourceSystem, syncCursors.sourceScope],
              set: { cursorValue: cursor.cursorValue, updatedAt: createdAt },
            })
            .run();
        }
      });

      return { published: true, snapshotId, rowCount: rows.length, checksum, report };
    },

    abortStaging: (snapshotId, reason) => {
      return domainDb.runTransaction(() => {
        const res = domainDb.orm
          .update(datasetSnapshots)
          .set({
            status: "rejected",
            qualityReportJson: JSON.stringify({ ok: false, issues: [reason] }),
          })
          .where(
            and(
              eq(datasetSnapshots.snapshotId, snapshotId),
              eq(datasetSnapshots.status, "staging"),
            ),
          )
          .run();
        if (Number(res.changes) === 0) return false;
        domainDb.orm
          .delete(datasetPayloads)
          .where(eq(datasetPayloads.snapshotId, snapshotId))
          .run();
        return true;
      });
    },

    recoverStaleStaging: () => {
      return domainDb.runTransaction(() => {
        const staleRows = domainDb.orm
          .select({ snapshotId: datasetSnapshots.snapshotId })
          .from(datasetSnapshots)
          .where(eq(datasetSnapshots.status, "staging"))
          .all();
        const reportJson = JSON.stringify({
          ok: false,
          issues: ["Aborted staging snapshot on restart"],
        });
        for (const row of staleRows) {
          domainDb.orm
            .update(datasetSnapshots)
            .set({ status: "rejected", qualityReportJson: reportJson })
            .where(eq(datasetSnapshots.snapshotId, row.snapshotId))
            .run();
          domainDb.orm
            .delete(datasetPayloads)
            .where(eq(datasetPayloads.snapshotId, row.snapshotId))
            .run();
        }
        return staleRows.length;
      });
    },

    listDatasets: () => {
      const nowMs = now();
      const rows = selectDatasetsWithRowCount().orderBy(asc(datasets.datasetId)).all();
      return rows.map((row) => ({
        datasetId: row.datasetId,
        ownerExtensionId: row.ownerExtensionId,
        schemaVersion: row.schemaVersion,
        currentSnapshotId: row.currentSnapshotId,
        staleAfterMs: row.staleAfterMs,
        lastSyncedAt: row.lastSyncedAt,
        lastSyncStatus: row.lastSyncStatus,
        lastError: row.lastError,
        isStale: computeIsStale(row.lastSyncedAt, row.staleAfterMs, nowMs),
        rowCount: row.activeRowCount,
        updatedAt: row.updatedAt,
      }));
    },

    readActiveRows: (datasetId, opts) => {
      const ds = ensureDataset(datasetId);
      const offset = clampOffset(opts?.offset);
      const limit = clampLimit(opts?.limit);
      const isStale = computeIsStale(ds.lastSyncedAt, ds.staleAfterMs, now());

      if (!ds.currentSnapshotId) {
        return {
          datasetId,
          snapshotId: null,
          totalRows: 0,
          offset,
          limit,
          isStale,
          lastSyncedAt: ds.lastSyncedAt,
          lastSyncStatus: ds.lastSyncStatus,
          lastError: ds.lastError,
          rows: [],
        };
      }

      const payload = domainDb.orm
        .select({ rowsJson: datasetPayloads.rowsJson })
        .from(datasetPayloads)
        .where(eq(datasetPayloads.snapshotId, ds.currentSnapshotId))
        .get();
      const allRows = payload
        ? (JSON.parse(payload.rowsJson) as Array<Record<string, unknown>>)
        : [];

      return {
        datasetId,
        snapshotId: ds.currentSnapshotId,
        totalRows: allRows.length,
        offset,
        limit,
        isStale,
        lastSyncedAt: ds.lastSyncedAt,
        lastSyncStatus: ds.lastSyncStatus,
        lastError: ds.lastError,
        rows: allRows.slice(offset, offset + limit),
      };
    },

    getCursor: (datasetId, sourceSystem, sourceScope) => {
      const row = domainDb.orm
        .select({ cursorValue: syncCursors.cursorValue })
        .from(syncCursors)
        .where(
          and(
            eq(syncCursors.datasetId, datasetId),
            eq(syncCursors.sourceSystem, sourceSystem),
            eq(syncCursors.sourceScope, sourceScope),
          ),
        )
        .get();
      return row?.cursorValue ?? null;
    },
  };
}
