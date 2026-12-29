import type { PersistentApprovalStore } from "./approvals.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { DomainDb } from "./storage/db.js";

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

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_JOB_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_KEEP_SUPERSEDED_PER_DATASET = 10;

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
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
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
      const runRes = options.domainDb.db
        .prepare(
          `DELETE FROM job_runs
           WHERE status IN ('succeeded', 'failed', 'aborted')
             AND finished_at IS NOT NULL
             AND finished_at <= ?`,
        )
        .run(cutoffIso);
      prunedJobRuns = Number(runRes.changes);

      const datasetIds = options.domainDb.db
        .prepare("SELECT dataset_id FROM datasets")
        .all() as Array<{ dataset_id: string }>;

      for (const ds of datasetIds) {
        const oldSnaps = options.domainDb.db
          .prepare(
            `SELECT snapshot_id FROM dataset_snapshots
             WHERE dataset_id = ? AND status IN ('superseded', 'rejected')
             ORDER BY created_at DESC
             LIMIT -1 OFFSET ?`,
          )
          .all(ds.dataset_id, keepSuperseded) as Array<{ snapshot_id: string }>;

        for (const snap of oldSnaps) {
          options.domainDb.db
            .prepare("DELETE FROM dataset_snapshots WHERE snapshot_id = ?")
            .run(snap.snapshot_id);
          prunedDatasetSnapshots += 1;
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
          console.warn("[coco] maintenance sweep failed:", err);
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
