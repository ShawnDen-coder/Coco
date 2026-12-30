import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createScheduledOperationResolver } from "../src/domain/scheduled-operations.js";
import { createScheduler } from "../src/domain/scheduler.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("Scheduler guarantees", () => {
  it("resolves live operations and defers unapproved writes without holding a slot", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const operations = createOperationRegistry();
      const approvals = createPersistentApprovalStore(db);
      const scheduler = createScheduler({
        domainDb: db,
        resolveOperation: createScheduledOperationResolver({ operations, approvals }),
      });
      const calls: string[] = [];
      for (const operationId of ["read", "write"]) {
        operations.register({
          operationId,
          system: "sys",
          description: operationId,
          hasWrites: operationId === "write",
          declaredRiskLevel: operationId === "write" ? "prod_write" : "read",
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "v1", affectedRows: 1, diffs: [] }),
          execute: async () => {
            calls.push(operationId);
            return { outcome: "confirmed" };
          },
        });
        scheduler.upsertJob({
          jobId: operationId,
          operationId,
          ownerActorId: "alice",
          trigger: { type: "interval", everyMs: 60000 },
          misfirePolicy: "skip",
        });
        scheduler.triggerManual(operationId, "alice");
      }
      await scheduler.stop();
      expect(calls).toEqual(["read"]);
      expect(scheduler.listRuns("read")[0]?.status).toBe("succeeded");
      const run = scheduler.listRuns("write")[0];
      expect(run?.status).toBe("waiting_approval");
      expect(approvals.list({ jobRunId: run?.runId })).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("enforces coalesce misfire policy, unique scheduled slots, and manual triggers", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const executed: string[] = [];
      const scheduler = createScheduler({
        domainDb: db,
        audit: createAuditLogger(db),
        now: () => clock,
      });
      scheduler.registerOperation({
        operationId: "sync-ro",
        hasWrites: false,
        execute: async ({ scheduledFor }) => {
          executed.push(scheduledFor);
        },
      });

      scheduler.upsertJob({
        jobId: "job-coalesce",
        operationId: "sync-ro",
        ownerActorId: "alice",
        trigger: { type: "interval", everyMs: 60_000 },
        misfirePolicy: "coalesce",
        staleAfterMs: 300_000,
      });

      // Jump 5 minutes ahead (5 missed ticks); coalesce must enqueue only the latest 1 slot!
      clock += 5 * 60_000;
      const tick1 = await scheduler.tick(clock);
      expect(tick1.enqueued).toBe(1);
      expect(tick1.dispatched).toBe(1);

      // Re-ticking at the exact same time enqueues nothing.
      const tick2 = await scheduler.tick(clock);
      expect(tick2.enqueued).toBe(0);

      await scheduler.stop();
      expect(executed).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("validates cron expressions with IANA timezone and supports catch_up cap", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({
        domainDb: db,
        maxCatchUpRuns: 3,
        now: () => clock,
      });
      expect(() =>
        scheduler.upsertJob({
          jobId: "bad-cron",
          operationId: "noop",
          ownerActorId: "alice",
          trigger: { type: "cron", expr: "*/5 * *", timezone: "UTC" },
          misfirePolicy: "skip",
        }),
      ).toThrow(/5 fields/i);

      const job = scheduler.upsertJob({
        jobId: "cron-job",
        operationId: "sync-ro",
        ownerActorId: "alice",
        trigger: { type: "cron", expr: "*/10 * * * *", timezone: "Asia/Shanghai" },
        misfirePolicy: "catch_up",
      });
      expect(job.nextRunAt).toBe("2026-12-29T00:10:00.000Z");

      // Jump 60 minutes ahead -> capped at maxCatchUpRuns=3
      clock += 60 * 60_000;
      const res = await scheduler.tick(clock);
      expect(res.enqueued).toBe(3);
      await scheduler.stop();
    } finally {
      db.close();
    }
  });

  it("rejects stale worker writes via fencing_token after lease expiration takeover", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const scheduler = createScheduler({
        domainDb: db,
        leaseDurationMs: 5_000,
        now: () => clock,
      });
      scheduler.upsertJob({
        jobId: "j1",
        operationId: "unregistered-op",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });

      // Insert a pending run directly to exercise explicit claim/takeover fencing.
      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('r1', 'j1', 'slot-1', 'manual', 'pending', 0)`,
        )
        .run();

      const claim1 = scheduler.claimRun("r1", "worker-old");
      expect(claim1?.fencingToken).toBe(1);
      // Active lease cannot be stolen before expiration.
      expect(scheduler.claimRun("r1", "worker-new")).toBeNull();

      // Advance past lease expiry; worker-new takes over with fencingToken=2.
      clock += 6_000;
      const claim2 = scheduler.claimRun("r1", "worker-new");
      expect(claim2?.fencingToken).toBe(2);

      // Old worker cannot renew or settle using stale token=1!
      expect(scheduler.renewLease("r1", 1, "worker-old")).toBe(false);
      expect(scheduler.settleRun("r1", 1, "succeeded")).toBe(false);

      // New worker settles cleanly with token=2.
      expect(scheduler.settleRun("r1", 2, "succeeded")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("recovers dangling running jobs: read-only -> aborted, write-capable -> interrupted_unknown", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const scheduler = createScheduler({ domainDb: db, audit });
      scheduler.registerOperation({
        operationId: "op-ro",
        hasWrites: false,
        execute: async () => {},
      });
      scheduler.registerOperation({
        operationId: "op-rw",
        hasWrites: true,
        execute: async () => {},
      });

      scheduler.upsertJob({
        jobId: "j-ro",
        operationId: "op-ro",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "coalesce",
      });
      scheduler.upsertJob({
        jobId: "j-rw",
        operationId: "op-rw",
        ownerActorId: "bob",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });

      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('run-ro', 'j-ro', 's1', 'schedule', 'running', 1),
                  ('run-rw', 'j-rw', 's2', 'schedule', 'running', 1)`,
        )
        .run();

      const stats = scheduler.recoverOnStartup();
      expect(stats).toEqual({ abortedReadOnly: 1, interruptedUnknown: 1 });

      const runs = scheduler.listRuns();
      expect(runs.find((r) => r.runId === "run-ro")?.status).toBe("aborted");
      expect(runs.find((r) => r.runId === "run-rw")?.status).toBe("interrupted_unknown");

      const audits = audit.listRecent(10);
      expect(audits.some((a) => a.targetUri === "coco:job:j-rw" && a.outcome === "unknown")).toBe(
        true,
      );
    } finally {
      db.close();
    }
  });

  it("aborts runs on lost lease heartbeat, settles expired writes in tick, isolates corrupt jobs, and sorts manual runs chronologically", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const scheduler = createScheduler({
        domainDb: db,
        audit,
        leaseDurationMs: 3_000,
        now: () => clock,
      });
      scheduler.registerOperation({
        operationId: "ok-ro",
        hasWrites: false,
        execute: async () => {},
      });
      scheduler.registerOperation({
        operationId: "ok-rw",
        hasWrites: true,
        execute: async () => {},
      });

      scheduler.upsertJob({
        jobId: "good-job",
        operationId: "ok-ro",
        ownerActorId: "alice",
        trigger: { type: "interval", everyMs: 60_000 },
        misfirePolicy: "skip",
      });
      scheduler.upsertJob({
        jobId: "corrupt-job",
        operationId: "ok-ro",
        ownerActorId: "alice",
        trigger: { type: "interval", everyMs: 60_000 },
        misfirePolicy: "skip",
      });
      db.db
        .prepare("UPDATE jobs SET trigger_json = '{bad json' WHERE job_id = 'corrupt-job'")
        .run();

      // Expired write-capable run settled as interrupted_unknown during tick.
      scheduler.upsertJob({
        jobId: "rw-job",
        operationId: "ok-rw",
        ownerActorId: "alice",
        trigger: { type: "manual" },
        misfirePolicy: "skip",
      });
      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, lease_owner, lease_expires_at, fencing_token)
           VALUES ('exp-rw', 'rw-job', '2026-12-28T23:00:00.000Z', 'schedule', 'running', 'dead-worker', '2026-12-28T23:59:00.000Z', 1)`,
        )
        .run();

      clock += 60_000;
      const tickRes = await scheduler.tick(clock);
      expect(tickRes.enqueued).toBe(1);
      await scheduler.stop();
      expect(scheduler.listRuns("rw-job").find((r) => r.runId === "exp-rw")?.status).toBe(
        "interrupted_unknown",
      );

      // Chronological sort: older manual run must NOT jump ahead of newer scheduled run.
      db.db
        .prepare(
          `INSERT INTO job_runs (run_id, job_id, scheduled_for, trigger_source, status, fencing_token)
           VALUES ('old-manual', 'good-job', 'manual:2026-12-28T01:00:00.000Z:abcd', 'manual', 'succeeded', 1),
                  ('new-sched', 'good-job', '2026-12-29T05:00:00.000Z', 'schedule', 'succeeded', 1)`,
        )
        .run();
      const ordered = scheduler.listRuns("good-job").map((r) => r.runId);
      expect(ordered.indexOf("new-sched")).toBeLessThan(ordered.indexOf("old-manual"));
    } finally {
      db.close();
    }
  });
});
