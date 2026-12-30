import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createPersistentApprovalStore,
  createStandingGrantStore,
} from "../src/domain/approvals.js";
import { createAuditLogger } from "../src/domain/audit.js";
import type { UserPrincipal } from "../src/domain/auth.js";
import { computeCanonicalArgsHash } from "../src/domain/canonical.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { invokeGuardedOperation } from "../src/domain/operation-tools.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { openDomainDb } from "../src/domain/storage/db.js";

const operatorUser: UserPrincipal = {
  kind: "user",
  actorId: "op-1",
  displayName: "Operator",
  roles: ["operator"],
  scopes: ["scope-a"],
  authMode: "local",
};

const approverUser: UserPrincipal = {
  kind: "user",
  actorId: "ap-1",
  displayName: "Approver",
  roles: ["approver"],
  scopes: ["scope-a"],
  authMode: "local",
};

describe("PersistentApprovalStore & StandingGrantStore", () => {
  it("enforces scope, role, canonicalArgsHash bindings, and expiry sweep", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const approvals = createPersistentApprovalStore(db, { audit, now: () => clock });
      const rec = approvals.create({
        kind: "operation",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        riskLevel: "prod_write",
        canonicalArgsHash: "hash-expected",
        ttlMs: 60_000,
      });

      expect(() =>
        approvals.resolve({
          approvalId: rec.approvalId,
          targetScope: "scope-b",
          actor: approverUser,
          decision: "approve",
        }),
      ).toThrow(/scope mismatch/i);

      expect(() =>
        approvals.resolve({
          approvalId: rec.approvalId,
          targetScope: "scope-a",
          actor: operatorUser,
          decision: "approve",
        }),
      ).toThrow(/approver/i);

      expect(() =>
        approvals.resolve({
          approvalId: rec.approvalId,
          targetScope: "scope-a",
          actor: approverUser,
          decision: "approve",
          expectedCanonicalArgsHash: "hash-tampered",
        }),
      ).toThrow(/hash mismatch/i);

      expect(audit.listRecent().filter((row) => row.outcome === "denied")).toHaveLength(2);
      const resolved = approvals.resolve({
        approvalId: rec.approvalId,
        targetScope: "scope-a",
        actor: approverUser,
        decision: "approve",
        expectedCanonicalArgsHash: "hash-expected",
      });
      expect(resolved.status).toBe("approved");
      expect(resolved.decidedByActorId).toBe("ap-1");

      const expired = approvals.create({
        kind: "operation",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        riskLevel: "prod_write",
        canonicalArgsHash: "expired",
        ttlMs: 1,
      });
      clock += 2;
      expect(() =>
        approvals.resolve({
          approvalId: expired.approvalId,
          targetScope: "scope-a",
          actor: approverUser,
          decision: "approve",
        }),
      ).toThrow(/expired/i);
      expect(approvals.get(expired.approvalId)?.status).toBe("expired");

      // Overdue pending approvals expire in DB sweep.
      approvals.create({
        kind: "tool_call",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        riskLevel: "draft_write",
        canonicalArgsHash: "hash-2",
        ttlMs: 1_000,
      });
      clock += 2_000;
      expect(approvals.expireOverdue()).toBe(1);
    } finally {
      db.close();
    }
  });

  it("claims execution before awaiting preimage and releases on a failed read", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const engine = createChangeSetEngine(db, {});
      const { changesetId } = engine.createDraft({
        operationId: "item.update",
        requesterActorId: "op",
        targetScope: "scope",
        steps: [
          {
            stepId: "apply",
            operationId: "item.update",
            targetUri: "sys:scope:Item/1",
            args: {},
            expectedPreimageHash: "v1",
          },
        ],
      });
      let runs = 0;
      const input = {
        changesetId,
        actor: operatorUser,
        runStep: async () => {
          runs++;
          return { outcome: "confirmed" as const };
        },
      };
      await expect(
        engine.execute({
          ...input,
          readPreimage: async () => {
            throw new Error("offline");
          },
        }),
      ).rejects.toThrow("offline");
      const concurrent = () => engine.execute({ ...input, readPreimage: async () => "v1" });
      const results = await Promise.allSettled([concurrent(), concurrent()]);
      expect(runs).toBe(1);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
      expect(engine.get(changesetId)?.status).toBe("completed");
    } finally {
      db.close();
    }
  });

  it("enforces standing grant limits, expiration, and immediate revocation", async () => {
    const clock = 1_000;
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const grants = createStandingGrantStore(db, { now: () => clock });
      const grant = grants.create({
        ownerActorId: "alice",
        allowedOperationIds: ["sync-draft"],
        allowedScopes: ["scope-a"],
        maxRiskLevel: "draft_write",
        maxAffectedRows: 5,
        ttlMs: 10_000,
      });

      expect(
        grants.evaluate({
          grantId: grant.grantId,
          operationId: "sync-draft",
          scope: "scope-a",
          riskLevel: "draft_write",
          affectedRows: 5,
        }).allowed,
      ).toBe(true);

      expect(
        grants.evaluate({
          grantId: grant.grantId,
          operationId: "sync-draft",
          scope: "scope-a",
          riskLevel: "prod_write",
          affectedRows: 1,
        }).allowed,
      ).toBe(false);

      expect(
        grants.evaluate({
          grantId: grant.grantId,
          operationId: "sync-draft",
          scope: "scope-a",
          riskLevel: "draft_write",
          affectedRows: 6,
        }).allowed,
      ).toBe(false);

      expect(grants.revoke(grant.grantId, "alice")).toBe(true);
      expect(
        grants.evaluate({
          grantId: grant.grantId,
          operationId: "sync-draft",
          scope: "scope-a",
          riskLevel: "draft_write",
          affectedRows: 1,
        }).allowed,
      ).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("ChangeSetEngine durable outbox & unknown halt", () => {
  it("halts dependent steps on unknown, refuses replay, and unblocks only after manual verification", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const approvals = createPersistentApprovalStore(db, { audit });
      const engine = createChangeSetEngine(db, { approvals, audit });

      const cs = engine.createDraft({
        operationId: "multi-step",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        steps: [
          { stepId: "s1", operationId: "write-a", targetUri: "sys-a:p1:Item/1", args: { v: 1 } },
          {
            stepId: "s2",
            dependsOn: ["s1"],
            operationId: "write-b",
            targetUri: "sys-b:p1:Item/2",
            args: { v: 2 },
          },
        ],
      });

      const executed: string[] = [];
      const afterUnknown = await engine.execute({
        changesetId: cs.changesetId,
        actor: operatorUser,
        runStep: async (step) => {
          executed.push(step.stepId);
          return {
            outcome: "unknown",
            recoveryHint: "Check remote Item/1",
          };
        },
      });
      expect(executed).toEqual(["s1"]);
      expect(afterUnknown.status).toBe("blocked_unknown");
      expect(afterUnknown.steps[1]?.outcome).toBe("not_attempted");

      // Automatic replay while blocked_unknown is forbidden.
      await expect(
        engine.execute({
          changesetId: cs.changesetId,
          actor: operatorUser,
          runStep: async () => ({ outcome: "confirmed" }),
        }),
      ).rejects.toThrow(/blocked on an unknown/i);

      // Manual verification settles s1 -> confirmed, unblocking s2!
      const verified = engine.settleUnknownStep({
        changesetId: cs.changesetId,
        stepId: "s1",
        resolution: "confirmed",
        actorId: "ap-1",
      });
      expect(verified.status).toBe("draft");

      const done = await engine.execute({
        changesetId: cs.changesetId,
        actor: operatorUser,
        runStep: async (step) => {
          executed.push(step.stepId);
          return { outcome: "confirmed" };
        },
      });
      expect(executed).toEqual(["s1", "s2"]);
      expect(done.status).toBe("completed");
    } finally {
      db.close();
    }
  });

  it("supersedes approval on CAS preimageHash drift and marks crashed in_flight steps unknown on restart", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const approvals = createPersistentApprovalStore(db);
      const engine = createChangeSetEngine(db, { approvals });
      const appRec = approvals.create({
        kind: "operation",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        riskLevel: "prod_write",
        canonicalArgsHash: computeCanonicalArgsHash({ x: 1 }),
      });
      approvals.resolve({
        approvalId: appRec.approvalId,
        targetScope: "scope-a",
        actor: approverUser,
        decision: "approve",
      });

      const cs = engine.createDraft({
        operationId: "cas-op",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        steps: [
          {
            stepId: "s1",
            operationId: "write-a",
            targetUri: "sys-a:p1:Item/1",
            args: { x: 1 },
            expectedPreimageHash: "old-hash",
          },
        ],
      });

      let ran = false;
      const drifted = await engine.execute({
        changesetId: cs.changesetId,
        approvalId: appRec.approvalId,
        actor: operatorUser,
        readPreimage: async () => "new-remote-hash",
        runStep: async () => {
          ran = true;
          return { outcome: "confirmed" };
        },
      });
      expect(ran).toBe(false);
      expect(drifted.status).toBe("partial_failed");
      expect(approvals.get(appRec.approvalId)?.status).toBe("superseded");

      // Simulate restart with a step stuck in_flight.
      const csCrash = engine.createDraft({
        operationId: "crash-op",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        steps: [{ stepId: "s1", operationId: "write-a", targetUri: "sys-a:p1:Item/9", args: {} }],
      });
      db.db
        .prepare("UPDATE changeset_steps SET outcome = 'in_flight' WHERE changeset_id = ?")
        .run(csCrash.changesetId);
      expect(engine.recoverOnStartup()).toEqual({ blockedChangeSets: 1, unknownSteps: 1 });
      expect(engine.get(csCrash.changesetId)?.status).toBe("blocked_unknown");
      expect(engine.get(csCrash.changesetId)?.steps[0]?.outcome).toBe("unknown");

      // Rejects cyclic step dependencies at draft creation time.
      expect(() =>
        engine.createDraft({
          operationId: "cyclic-op",
          requesterActorId: "op-1",
          targetScope: "scope-a",
          steps: [
            { stepId: "a", dependsOn: ["b"], operationId: "w", targetUri: "s:p:I/1", args: {} },
            { stepId: "b", dependsOn: ["a"], operationId: "w", targetUri: "s:p:I/2", args: {} },
          ],
        }),
      ).toThrow(/cycle/i);

      // Executes steps in topological order even if dependent step is listed first.
      const ordered = engine.createDraft({
        operationId: "topo-op",
        requesterActorId: "op-1",
        targetScope: "scope-a",
        steps: [
          {
            stepId: "second",
            dependsOn: ["first"],
            operationId: "w",
            targetUri: "s:p:I/2",
            args: {},
          },
          { stepId: "first", operationId: "w", targetUri: "s:p:I/1", args: {} },
        ],
      });
      const orderLog: string[] = [];
      const topoDone = await engine.execute({
        changesetId: ordered.changesetId,
        actor: operatorUser,
        runStep: async (step) => {
          orderLog.push(step.stepId);
          return { outcome: "confirmed" };
        },
      });
      expect(orderLog).toEqual(["first", "second"]);
      expect(topoDone.status).toBe("completed");
    } finally {
      db.close();
    }
  });

  it("routes guarded operation writes through ChangeSetEngine and contains thrown errors as unknown", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const approvals = createPersistentApprovalStore(db);
      const changesets = createChangeSetEngine(db, { approvals });
      const operations = createOperationRegistry();
      let shouldThrow = false;
      operations.register({
        operationId: "demo.write",
        system: "demo",
        description: "write op",
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        inputSchema: z.object({ id: z.string() }),
        preview: async (input) => ({
          targetUris: [`coco:demo:item/${input.id}`],
          preimageHash: "h1",
          diffs: [],
          affectedRows: 1,
        }),
        execute: async () => {
          if (shouldThrow) throw new Error("network dropped mid-write");
          return { outcome: "confirmed" };
        },
      });

      const uiBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 5_000,
        onApprovalCreated: (record) => {
          approvals.resolve({
            approvalId: record.approvalId,
            targetScope: record.targetScope,
            actor: approverUser,
            decision: "approve",
          });
          uiBridge.notifySettled(record.approvalId, true);
        },
      });

      const ok = await invokeGuardedOperation({
        operations,
        approvals,
        changesets,
        uiBridge,
        operationId: "demo.write",
        rawInput: { id: "1" },
        principal: operatorUser,
        scope: "scope-a",
      });
      expect(ok.outcome).toBe("confirmed");
      expect(changesets.list(5)[0]?.status).toBe("completed");
      expect(approvals.list({ status: "superseded" })).toHaveLength(1);

      shouldThrow = true;
      const unknownRes = await invokeGuardedOperation({
        operations,
        approvals,
        changesets,
        uiBridge,
        operationId: "demo.write",
        rawInput: { id: "2" },
        principal: operatorUser,
        scope: "scope-a",
      });
      expect(unknownRes.outcome).toBe("unknown");
      expect(changesets.list(5)[0]?.status).toBe("blocked_unknown");
    } finally {
      db.close();
    }
  });
});
