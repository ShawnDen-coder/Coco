import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createPersistentApprovalStore,
  createStandingGrantStore,
} from "../src/domain/approvals.js";
import type { SchedulerPrincipal, UserPrincipal } from "../src/domain/auth.js";
import { sanitizeInline } from "../src/domain/canonical.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { createDataSnapshotStore } from "../src/domain/data-snapshots.js";
import { createDatasetStore } from "../src/domain/datasets.js";
import { createMaintenanceWorker } from "../src/domain/maintenance.js";
import { invokeGuardedOperation } from "../src/domain/operation-tools.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { createUiActionRegistry } from "../src/domain/ui-actions.js";

const user: UserPrincipal = {
  kind: "user",
  actorId: "alice",
  displayName: "Alice",
  roles: ["approver"],
  scopes: ["scope-a"],
  authMode: "local",
};

const schedulerActor: SchedulerPrincipal = {
  kind: "scheduler",
  actorId: "scheduler:job-1",
  ownerActorId: "alice",
  grantId: null,
  scopes: ["scope-a"],
};

describe("Slice 4 & maintenance", () => {
  it("stores structured dataRef snapshots, pages them, rejects expired/oversized, and cleans up", async () => {
    let clock = 1_000;
    const dir = mkdtempSync(join(tmpdir(), "coco-snap-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = createDataSnapshotStore(db, {
        snapshotsDir: dir,
        maxBytes: 2_000,
        defaultTtlMs: 5_000,
        now: () => clock,
      });

      const snap = store.put({
        sessionId: "s1",
        data: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }],
      });
      expect(snap.hasMore).toBe(true);
      expect(snap.rowCount).toBe(6);

      expect(() =>
        store.readPage(snap.dataRef, {
          assertSessionAccess: (id) => {
            throw new Error(`denied ${id}`);
          },
        }),
      ).toThrow("denied s1");
      const page = store.readPage(snap.dataRef, { offset: 2, limit: 2 });
      expect(page.data).toEqual([{ id: 3 }, { id: 4 }]);
      expect(page.hasMore).toBe(true);

      expect(() => store.put({ data: "x".repeat(3_000) })).toThrow(/max size/i);

      clock += 6_000;
      expect(() => store.readPage(snap.dataRef)).toThrow(/expired/i);
      expect(store.cleanupExpired()).toBe(1);
      expect(existsSync(join(dir, `${snap.dataRef}.json`))).toBe(false);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("defers unauthorized scheduled writes, gates interactive writes via headless ui bridge, and guards CAS drift", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-op-tools-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const approvals = createPersistentApprovalStore(db);
      const grants = createStandingGrantStore(db);
      const dataSnapshots = createDataSnapshotStore(db, { snapshotsDir: dir });
      const uiBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 5_000,
      });

      let remoteVersion = "v1";
      let executions = 0;
      const operations = createOperationRegistry();
      operations.register({
        operationId: "write-item",
        description: "Write item",
        system: "sys-a",
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        inputSchema: z.object({ val: z.string() }),
        preview: async (input) => ({
          targetUris: ["sys-a:scope-a:Item/1"],
          preimageHash: remoteVersion,
          diffs: [
            { targetUri: "sys-a:scope-a:Item/1", field: "val", before: "old", after: input.val },
          ],
          affectedRows: 1,
        }),
        execute: async (input) => {
          executions += 1;
          return { outcome: "confirmed", details: { data: [{ ok: true, val: input.val }] } };
        },
      });

      // Unattended scheduler without qualifying grant defers immediately without running!
      const deferred = await invokeGuardedOperation({
        operations,
        approvals,
        grants,
        dataSnapshots,
        uiBridge,
        operationId: "write-item",
        rawInput: { val: "bad\u0000\u202eval" },
        principal: schedulerActor,
        scope: "scope-a",
        jobRunId: "run-1",
      });
      expect(deferred.deferredToApproval).toBe(true);
      expect(executions).toBe(0);
      expect(sanitizeInline("a\u202eb\nc")).toBe("a b c");

      // Interactive approve with CAS drift blocks execution!
      const confirmPromise = invokeGuardedOperation({
        operations,
        changesets: createChangeSetEngine(db, { approvals }),
        approvals,
        grants,
        dataSnapshots,
        uiBridge,
        operationId: "write-item",
        rawInput: { val: "hello" },
        principal: user,
        scope: "scope-a",
        sessionId: "s1",
      });
      await new Promise((r) => setTimeout(r, 10));
      const pending = approvals.list({ status: "pending", sessionId: "s1" })[0];
      expect(pending).toBeDefined();
      remoteVersion = "v2";
      approvals.resolve({
        approvalId: pending?.approvalId ?? "",
        targetScope: "scope-a",
        actor: user,
        decision: "approve",
      });
      uiBridge.notifySettled(pending?.approvalId ?? "", true);
      const drifted = await confirmPromise;
      expect(drifted.outcome).toBe("rejected");
      expect(drifted.summaryText).toMatch(/drifted/i);
      expect(executions).toBe(0);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists allowlisted ui_action states and runs maintenance cleanup", async () => {
    let clock = Date.parse("2026-12-29T10:00:00.000Z");
    const dir = mkdtempSync(join(tmpdir(), "coco-maint-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const uiActions = createUiActionRegistry(db);
      uiActions.register({
        actionType: "echo",
        paramsSchema: z.object({ text: z.string() }),
        execute: async ({ params }) => ({ echoed: params.text }),
      });

      await expect(
        uiActions.execute({
          sessionId: "s1",
          actionId: "a0",
          actionType: "unlisted",
          params: {},
          actor: user,
        }),
      ).rejects.toThrow(/not allowlisted/i);

      const applied = await uiActions.execute({
        sessionId: "s1",
        actionId: "a1",
        actionType: "echo",
        params: { text: "hi" },
        actor: user,
      });
      expect(applied.status).toBe("applied");
      expect(uiActions.listStates("s1")[0]?.result).toEqual({ echoed: "hi" });

      const approvals = createPersistentApprovalStore(db, { now: () => clock });
      approvals.create({
        kind: "tool_call",
        requesterActorId: "alice",
        targetScope: "s",
        riskLevel: "draft_write",
        canonicalArgsHash: "h",
        ttlMs: 1_000,
      });
      const dataSnapshots = createDataSnapshotStore(db, {
        snapshotsDir: dir,
        defaultTtlMs: 1_000,
        now: () => clock,
      });
      dataSnapshots.put({ data: [1, 2, 3] });

      const datasets = createDatasetStore(db, { now: () => clock });
      datasets.registerDataset({ datasetId: "d1" });
      datasets.stageAndPublish({ datasetId: "d1", rows: [{ id: 1 }] });
      datasets.stageAndPublish({ datasetId: "d1", rows: [{ id: 2 }] });
      datasets.stageAndPublish({ datasetId: "d1", rows: [{ id: 3 }] });

      clock += 2_000;
      const maint = createMaintenanceWorker({
        domainDb: db,
        approvals,
        dataSnapshots,
        keepSupersededPerDataset: 1,
        now: () => clock,
      });
      const stats = maint.runOnce(clock);
      expect(stats.expiredApprovals).toBe(1);
      expect(stats.cleanedSnapshots).toBe(1);
      expect(stats.prunedDatasetSnapshots).toBe(1);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
