import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import {
  DAY_MS,
  DEFAULT_JOB_RUN_RETENTION_MS,
  DEFAULT_KEEP_SUPERSEDED_PER_DATASET,
  DEFAULT_MAINTENANCE_INTERVAL_MS,
  HOUR_MS,
} from "../constants.js";
import { diagnosticErrorCode, logDiagnostic } from "../logger.js";
import type { PersistentApprovalStore } from "./approvals.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { DomainDb } from "./storage/db.js";
import {
  auditLogs,
  dataSnapshots,
  datasetSnapshots,
  datasets,
  jobRuns,
} from "./storage/schema/index.js";

const DEFAULT_AUDIT_RETENTION_MS = 90 * DAY_MS;
const DEFAULT_KEEP_BACKUPS = 10;

export interface MaintenanceStats {
  expiredApprovals: number;
  cleanedSnapshots: number;
  cleanedOrphanSnapshotFiles: number;
  prunedBackups: number;
  prunedJobRuns: number;
  prunedDatasetSnapshots: number;
  prunedAuditLogs: number;
}

export interface MaintenanceWorker {
  runOnce(nowMs?: number): MaintenanceStats;
  start(): void;
  stop(): void;
}

/**
 * Periodic SQLite & filesystem housekeeping:
 * expires overdue approvals, deletes TTL-expired `data_snapshots` and orphan snapshot files,
 * prunes stale `job_runs`, `audit_logs`, and old `superseded`/`rejected` dataset snapshot records,
 * and checkpoints WAL.
 */
export function createMaintenanceWorker(options: {
  domainDb: DomainDb;
  approvals: PersistentApprovalStore;
  dataSnapshots: DataSnapshotStore;
  sweepResources?: () => void;
  snapshotsDir?: string;
  backupsDir?: string;
  keepBackups?: number;
  intervalMs?: number;
  jobRunRetentionMs?: number;
  auditRetentionMs?: number;
  keepSupersededPerDataset?: number;
  now?: () => number;
}): MaintenanceWorker {
  const intervalMs = options.intervalMs ?? DEFAULT_MAINTENANCE_INTERVAL_MS;
  const jobRunRetentionMs = options.jobRunRetentionMs ?? DEFAULT_JOB_RUN_RETENTION_MS;
  const auditRetentionMs = options.auditRetentionMs ?? DEFAULT_AUDIT_RETENTION_MS;
  const keepSuperseded = options.keepSupersededPerDataset ?? DEFAULT_KEEP_SUPERSEDED_PER_DATASET;
  const keepBackups = options.keepBackups ?? DEFAULT_KEEP_BACKUPS;
  const now = options.now ?? (() => Date.now());
  let timer: NodeJS.Timeout | undefined;

  const pruneOldBackups = (): number => {
    if (!options.backupsDir || !existsSync(options.backupsDir)) return 0;
    const files = readdirSync(options.backupsDir)
      .filter((entry) => /^coco-v\d+-.+\.sqlite$/.test(entry))
      .map((entry) => {
        const fullPath = join(options.backupsDir as string, entry);
        try {
          return { fullPath, mtimeMs: statSync(fullPath).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((item): item is { fullPath: string; mtimeMs: number } => item !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    let removed = 0;
    for (const stale of files.slice(Math.max(0, keepBackups))) {
      try {
        unlinkSync(stale.fullPath);
        removed += 1;
      } catch {
        // Ignore transient cleanup failures.
      }
    }
    return removed;
  };

  const cleanOrphanSnapshotFiles = (nowMs: number): number => {
    if (!options.snapshotsDir || !existsSync(options.snapshotsDir)) return 0;
    const knownPaths = new Set(
      options.domainDb.orm
        .select({ payloadPath: dataSnapshots.payloadPath })
        .from(dataSnapshots)
        .all()
        .map((r) => r.payloadPath),
    );
    let removed = 0;
    for (const entry of readdirSync(options.snapshotsDir)) {
      if (!entry.endsWith(".json")) continue;
      const fullPath = join(options.snapshotsDir, entry);
      if (knownPaths.has(fullPath)) continue;
      try {
        if (nowMs - statSync(fullPath).mtimeMs > HOUR_MS) {
          unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        // Ignore transient cleanup failures.
      }
    }
    return removed;
  };

  const runOnce = (nowMs = now()): MaintenanceStats => {
    const expiredApprovals = options.approvals.expireOverdue(nowMs);
    const cleanedSnapshots = options.dataSnapshots.cleanupExpired(nowMs);
    const cleanedOrphanSnapshotFiles = cleanOrphanSnapshotFiles(nowMs);
    const prunedBackups = pruneOldBackups();
    const cutoffIso = new Date(nowMs - jobRunRetentionMs).toISOString();
    const auditCutoffIso = new Date(nowMs - auditRetentionMs).toISOString();

    options.sweepResources?.();
    let prunedJobRuns = 0;
    let prunedDatasetSnapshots = 0;
    let prunedAuditLogs = 0;

    options.domainDb.runTransaction(() => {
      const runRes = options.domainDb.orm
        .delete(jobRuns)
        .where(
          and(
            inArray(jobRuns.status, ["succeeded", "failed", "aborted"]),
            isNotNull(jobRuns.finishedAt),
            lte(jobRuns.finishedAt, cutoffIso),
          ),
        )
        .run();
      prunedJobRuns = Number(runRes.changes);

      const auditRes = options.domainDb.orm
        .delete(auditLogs)
        .where(lte(auditLogs.ts, auditCutoffIso))
        .run();
      prunedAuditLogs = Number(auditRes.changes);

      const datasetIds = options.domainDb.orm
        .select({ datasetId: datasets.datasetId })
        .from(datasets)
        .all();

      for (const ds of datasetIds) {
        const snapRows = options.domainDb.orm
          .select({ snapshotId: datasetSnapshots.snapshotId })
          .from(datasetSnapshots)
          .where(
            and(
              eq(datasetSnapshots.datasetId, ds.datasetId),
              inArray(datasetSnapshots.status, ["superseded", "rejected"]),
            ),
          )
          .orderBy(desc(datasetSnapshots.createdAt))
          .all();

        const toDelete = snapRows.slice(keepSuperseded).map((row) => row.snapshotId);
        if (toDelete.length > 0) {
          const delRes = options.domainDb.orm
            .delete(datasetSnapshots)
            .where(inArray(datasetSnapshots.snapshotId, toDelete))
            .run();
          prunedDatasetSnapshots += Number(delRes.changes);
        }
      }
    });

    options.domainDb.checkpoint();

    return {
      expiredApprovals,
      cleanedSnapshots,
      cleanedOrphanSnapshotFiles,
      prunedBackups,
      prunedJobRuns,
      prunedDatasetSnapshots,
      prunedAuditLogs,
    };
  };

  return {
    runOnce,
    start: () => {
      if (timer) return;
      timer = setInterval(() => {
        try {
          runOnce();
        } catch (err) {
          logDiagnostic("maintenance.failed", { errorCode: diagnosticErrorCode(err) });
        }
      }, intervalMs);
      timer.unref?.();
    },
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  };
}
