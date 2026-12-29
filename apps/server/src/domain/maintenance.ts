import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import {
  DEFAULT_JOB_RUN_RETENTION_MS,
  DEFAULT_KEEP_SUPERSEDED_PER_DATASET,
  DEFAULT_MAINTENANCE_INTERVAL_MS,
} from "../constants.js";
import { logWarn } from "../logger.js";
import type { PersistentApprovalStore } from "./approvals.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { DomainDb } from "./storage/db.js";
import { datasetSnapshots, datasets, jobRuns } from "./storage/schema.js";

export interface MaintenanceStats {
  expiredApprovals: number;
  cleanedSnapshots: number;
  prunedJobRuns: number;
  prunedDatasetSnapshots: number;
}

export interface MaintenanceWorker {
  runOnce(nowMs?: number): MaintenanceStats;
  start(): void;
  stop(): void;
}

/**
 * Periodic SQLite & filesystem housekeeping:
 * expires overdue approvals, deletes TTL-expired `data_snapshots`, prunes stale
 * `job_runs` and old `superseded`/`rejected` dataset snapshot records, and checkpoints WAL.
 */
export function createMaintenanceWorker(options: {
  domainDb: DomainDb;
  approvals: PersistentApprovalStore;
  dataSnapshots: DataSnapshotStore;
  intervalMs?: number;
  jobRunRetentionMs?: number;
  keepSupersededPerDataset?: number;
  now?: () => number;
}): MaintenanceWorker {
  const intervalMs = options.intervalMs ?? DEFAULT_MAINTENANCE_INTERVAL_MS;
  const jobRunRetentionMs = options.jobRunRetentionMs ?? DEFAULT_JOB_RUN_RETENTION_MS;
  const keepSuperseded = options.keepSupersededPerDataset ?? DEFAULT_KEEP_SUPERSEDED_PER_DATASET;
  const now = options.now ?? (() => Date.now());
  let timer: NodeJS.Timeout | undefined;

  const runOnce = (nowMs = now()): MaintenanceStats => {
    const expiredApprovals = options.approvals.expireOverdue(nowMs);
    const cleanedSnapshots = options.dataSnapshots.cleanupExpired(nowMs);
    const cutoffIso = new Date(nowMs - jobRunRetentionMs).toISOString();

    let prunedJobRuns = 0;
    let prunedDatasetSnapshots = 0;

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
      prunedJobRuns,
      prunedDatasetSnapshots,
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
          logWarn("maintenance sweep failed:", err);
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
