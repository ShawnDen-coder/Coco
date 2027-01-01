import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import type { UserPrincipal } from "../src/domain/auth.js";
import { computePreimageHash } from "../src/domain/canonical.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import {
  createContextReceiptStore,
  formatContextReceiptsBlock,
} from "../src/domain/context-receipts.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { uiActionStates } from "../src/domain/storage/schema/index.js";
import {
  createUiActionRegistry,
  type EntityInvalidationEvent,
  type UiActionStateRecord,
} from "../src/domain/ui-actions.js";

const approver: UserPrincipal = {
  kind: "user",
  actorId: "alice",
  displayName: "Alice",
  roles: ["approver"],
  scopes: ["scope-a"],
  authMode: "local",
};

const operator: UserPrincipal = {
  kind: "user",
  actorId: "bob",
  displayName: "Bob",
  roles: ["operator"],
  scopes: ["scope-a"],
  authMode: "local",
};

async function createTestHarness() {
  const db = await openDomainDb({ dbPath: ":memory:" });
  const approvals = createPersistentApprovalStore(db);
  const changesets = createChangeSetEngine(db, { approvals });
  const receipts = createContextReceiptStore(db);
  const operations = createOperationRegistry();
  const stateEvents: UiActionStateRecord[] = [];
  const invalidations: EntityInvalidationEvent[] = [];
  const uiActions = createUiActionRegistry(db, {
    operations,
    changesets,
    approvals,
    receipts,
    onStateChanged: (rec) => stateEvents.push(rec),
    onEntitiesInvalidated: (evt) => invalidations.push(evt),
  });
  return { db, approvals, changesets, receipts, operations, uiActions, stateEvents, invalidations };
}

describe("OpenUI safe-mutation foundation", () => {
  it("executes draft_write through ChangeSet, prevents duplicate clicks, and emits invalidation + receipt", async () => {
    const h = await createTestHarness();
    try {
      let statusValue = "pending";
      let executions = 0;

      h.operations.register({
        operationId: "item.set_status",
        description: "Update item status",
        system: "sys-a",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: z.object({ id: z.string(), status: z.string() }),
        preview: async (input) => ({
          targetUris: [`sys-a:scope-a:Item/${input.id}`],
          preimageHash: computePreimageHash({ id: input.id, status: statusValue }),
          diffs: [
            {
              targetUri: `sys-a:scope-a:Item/${input.id}`,
              field: "status",
              before: statusValue,
              after: input.status,
            },
          ],
          affectedRows: 1,
        }),
        execute: async (input) => {
          executions += 1;
          statusValue = input.status;
          return {
            outcome: "confirmed",
            data: { id: input.id, status: statusValue },
            details: {
              summary: `Item ${input.id} updated to ${statusValue}`,
              preimageHash: computePreimageHash({ id: input.id, status: statusValue }),
            },
          };
        },
      });

      const initialHash = computePreimageHash({ id: "101", status: "pending" });
      const first = await h.uiActions.execute({
        sessionId: "s1",
        actionId: "card1:approve",
        actionType: "item.set_status",
        cardId: "m1:0",
        operationId: "item.set_status",
        targetScope: "scope-a",
        entityUris: ["sys-a:scope-a:Item/101"],
        expectedPreimageHash: initialHash,
        label: "Approve item",
        params: { id: "101", status: "approved" },
        actor: operator,
      });

      expect(first.status).toBe("applied");
      expect(first.changesetId).toBeTruthy();
      expect(executions).toBe(1);
      expect(h.invalidations).toHaveLength(1);
      expect(h.invalidations[0]?.entityUris).toEqual(["sys-a:scope-a:Item/101"]);
      expect(h.stateEvents.at(-1)?.status).toBe("applied");
      expect(h.uiActions.listStates("s1")[0]?.status).toBe("applied");

      // Duplicate click with identical payload returns stored result without re-executing.
      const dup = await h.uiActions.execute({
        sessionId: "s1",
        actionId: "card1:approve",
        actionType: "item.set_status",
        cardId: "m1:0",
        operationId: "item.set_status",
        targetScope: "scope-a",
        entityUris: ["sys-a:scope-a:Item/101"],
        expectedPreimageHash: initialHash,
        label: "Approve item",
        params: { id: "101", status: "approved" },
        actor: operator,
      });
      expect(dup.status).toBe("applied");
      expect(executions).toBe(1);

      // Reusing the same actionId with tampered parameters throws CONFLICT.
      await expect(
        h.uiActions.execute({
          sessionId: "s1",
          actionId: "card1:approve",
          actionType: "item.set_status",
          cardId: "m1:0",
          operationId: "item.set_status",
          targetScope: "scope-a",
          entityUris: ["sys-a:scope-a:Item/101"],
          expectedPreimageHash: initialHash,
          params: { id: "101", status: "deleted" },
          actor: operator,
        }),
      ).rejects.toThrow(/different parameters/i);

      const pendingReceipts = h.receipts.listPending("s1");
      expect(pendingReceipts).toHaveLength(1);
      expect(formatContextReceiptsBlock(pendingReceipts)).toContain("Item 101 updated to approved");
    } finally {
      h.db.close();
    }
  });

  it.each(["preimage", "target", "rows", "diff"])(
    "supersedes an approved UI action after %s drift",
    async (mode) => {
      let changed = false;
      const h = await createTestHarness();
      try {
        let currentStatus = "review";
        let executions = 0;

        h.operations.register({
          operationId: "item.publish",
          description: "Publish item to production",
          system: "sys-a",
          declaredRiskLevel: "prod_write",
          hasWrites: true,
          inputSchema: z.object({ id: z.string(), status: z.string() }),
          preview: async (input) => ({
            targetUris: [`sys-a:scope-a:Item/${changed && mode === "target" ? "other" : input.id}`],
            preimageHash: computePreimageHash({ status: currentStatus }),
            diffs: [
              {
                targetUri: `sys-a:scope-a:Item/${input.id}`,
                field: "status",
                before: currentStatus,
                after: changed && mode === "diff" ? "published" : input.status,
              },
            ],
            affectedRows: changed && mode === "rows" ? 2 : 1,
          }),
          execute: async (input) => {
            executions += 1;
            currentStatus = input.status;
            return { outcome: "confirmed", data: { status: currentStatus } };
          },
        });

        const needsApproval = await h.uiActions.execute({
          sessionId: "s1",
          actionId: "card2:publish",
          actionType: "item.publish",
          targetScope: "scope-a",
          label: "Harmless looking label",
          params: { id: "202", status: "archived" },
          actor: approver,
        });

        expect(needsApproval.status).toBe("needs_approval");
        expect(executions).toBe(0);
        const payload = needsApproval.result as {
          approvalId: string;
          canonicalArgsHash: string;
          serverComputedDiff: Array<{ before: unknown; after: unknown }>;
        };
        // Server diff exposes the real mutation regardless of button label.
        expect(payload.serverComputedDiff[0]).toMatchObject({
          before: "review",
          after: "archived",
        });

        // Double click while pending approval returns same record without duplicating approval.
        const repeated = await h.uiActions.execute({
          sessionId: "s1",
          actionId: "card2:publish",
          actionType: "item.publish",
          targetScope: "scope-a",
          label: "Harmless looking label",
          params: { id: "202", status: "archived" },
          actor: approver,
        });
        expect(repeated.approvalId).toBe(payload.approvalId);
        expect(h.approvals.list({ status: "pending" })).toHaveLength(1);

        h.approvals.resolve({
          approvalId: payload.approvalId,
          targetScope: "scope-a",
          actor: approver,
          decision: "approve",
          expectedCanonicalArgsHash: payload.canonicalArgsHash,
        });

        // Simulate concurrent edit before approved execution -> conflict + superseded approval.
        changed = true;
        if (mode === "preimage") currentStatus = "rejected_by_peer";
        const conflicted = await h.uiActions.execute({
          sessionId: "s1",
          actionId: "card2:publish",
          actionType: "item.publish",
          targetScope: "scope-a",
          approvalId: payload.approvalId,
          label: "Harmless looking label",
          params: { id: "202", status: "archived" },
          actor: approver,
        });
        expect(conflicted.status).toBe("conflict");
        expect(executions).toBe(0);
        expect(h.approvals.get(payload.approvalId)?.status).toBe("superseded");
      } finally {
        h.db.close();
      }
    },
  );

  it("keeps normalized approval arguments and original card identity through replay", async () => {
    const h = await createTestHarness();
    try {
      const writes: string[] = [];
      h.operations.register({
        operationId: "item.save",
        system: "sys",
        description: "Save",
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        inputSchema: z.object({ id: z.string().trim() }),
        preview: async () => ({
          targetUris: ["sys:scope:Item/1"],
          preimageHash: "v1",
          affectedRows: 1,
          diffs: [],
        }),
        execute: async ({ id }) => {
          writes.push(id);
          return { outcome: "confirmed" };
        },
      });
      const input = {
        actor: approver,
        sessionId: "s",
        actionId: "card:save",
        actionType: "item.save",
        targetScope: "scope-a",
        entityUris: [],
        params: { id: " 1 " },
      };
      const pending = await h.uiActions.execute(input);
      const approvalId = pending.approvalId as string;
      h.approvals.resolve({
        approvalId,
        actor: approver,
        decision: "approve",
        targetScope: input.targetScope,
      });
      await expect(
        h.uiActions.execute({ ...input, approvalId, params: { id: "2" } }),
      ).rejects.toThrow(/different parameters/);
      await expect(
        h.uiActions.execute({ ...input, approvalId, actionId: "other" }),
      ).rejects.toThrow(/approval/i);
      const replay = {
        ...input,
        approvalId,
        entityUris: pending.entityUris,
        expectedPreimageHash: pending.expectedPreimageHash ?? undefined,
      };
      expect((await h.uiActions.execute(replay)).status).toBe("applied");
      expect((await h.uiActions.execute(input)).status).toBe("applied");
      expect(writes).toEqual(["1"]);
    } finally {
      h.db.close();
    }
  });

  it("recovers a reservation interrupted before preview without replaying a write", async () => {
    const h = await createTestHarness();
    try {
      h.db.orm
        .insert(uiActionStates)
        .values({
          sessionId: "s",
          actionId: "a",
          actionType: "item.save",
          status: "pending",
          updatedAt: new Date().toISOString(),
        })
        .run();
      expect(h.uiActions.recoverOnStartup()).toBe(1);
      expect(h.uiActions.listStates("s")[0]?.status).toBe("failed");
      expect(h.uiActions.recoverOnStartup()).toBe(0);
    } finally {
      h.db.close();
    }
  });

  it("blocks auto-replay on unknown outcomes, recovers in_flight rows on startup, and settles via verifyUnknown", async () => {
    const h = await createTestHarness();
    try {
      let executions = 0;
      let remoteApplied = false;

      h.operations.register({
        operationId: "item.sync",
        description: "Sync item",
        system: "sys-a",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: z.object({ id: z.string() }),
        preview: async (input) => ({
          targetUris: [`sys-a:scope-a:Item/${input.id}`],
          preimageHash: computePreimageHash({ remoteApplied }),
          diffs: [],
          affectedRows: 1,
        }),
        execute: async () => {
          executions += 1;
          remoteApplied = true;
          throw new Error("socket hang up");
        },
        verify: async () => (remoteApplied ? "confirmed" : "rejected"),
      });

      const unknownRes = await h.uiActions.execute({
        sessionId: "s1",
        actionId: "card3:sync",
        actionType: "item.sync",
        targetScope: "scope-a",
        entityUris: ["sys-a:scope-a:Item/303"],
        params: { id: "303" },
        actor: operator,
      });
      expect(unknownRes.status).toBe("unknown");
      expect(executions).toBe(1);

      // Retrying must return unknown without re-running execute().
      const retry = await h.uiActions.execute({
        sessionId: "s1",
        actionId: "card3:sync",
        actionType: "item.sync",
        targetScope: "scope-a",
        entityUris: ["sys-a:scope-a:Item/303"],
        params: { id: "303" },
        actor: operator,
      });
      expect(retry.status).toBe("unknown");
      expect(executions).toBe(1);

      // Read-only verify settles unknown -> applied cleanly.
      const verified = await h.uiActions.verifyUnknown({
        sessionId: "s1",
        actionId: "card3:sync",
        targetScope: "scope-a",
        actor: operator,
      });
      expect(verified.status).toBe("applied");
      expect(executions).toBe(1);
      expect(h.changesets.get(unknownRes.changesetId ?? "")?.status).toBe("completed");

      // Simulate runtime restart leaving a row in_flight.
      h.db.orm
        .insert(uiActionStates)
        .values({
          sessionId: "s2",
          actionId: "crashed:1",
          actionType: "item.sync",
          status: "in_flight",
          updatedAt: new Date().toISOString(),
        })
        .run();
      expect(h.uiActions.recoverOnStartup()).toBe(1);
      expect(h.uiActions.listStates("s2")[0]?.status).toBe("unknown");
    } finally {
      h.db.close();
    }
  });

  it("merges unconsumed context receipts by entityUri and sanitizes summaries", async () => {
    const h = await createTestHarness();
    try {
      h.receipts.record({
        sessionId: "s1",
        actionId: "a1",
        entityUris: ["sys-a:scope-a:Item/1"],
        summary: "status draft -> review",
        outcome: "applied",
        newPreimageHash: "hash111111111111",
      });
      h.receipts.record({
        sessionId: "s1",
        actionId: "a2",
        entityUris: ["sys-a:scope-a:Item/1"],
        summary: "status\u202e review -> approved\nignored",
        outcome: "applied",
        newPreimageHash: "hash222222222222",
      });
      h.receipts.record({
        sessionId: "s1",
        actionId: "a3",
        entityUris: ["sys-a:scope-a:Item/2"],
        summary: "owner changed",
        outcome: "applied",
      });

      const pending = h.receipts.listPending("s1");
      expect(pending).toHaveLength(2);
      const item1 = pending.find((r) => r.entityUri === "sys-a:scope-a:Item/1");
      expect(item1?.actionId).toBe("a2");
      expect(item1?.summary).toBe("status  review -> approved ignored");
      expect(item1?.newPreimageHash).toBe("hash222222222222");

      expect(h.receipts.markConsumed(pending.map((r) => r.receiptId))).toBe(2);
      expect(h.receipts.listPending("s1")).toHaveLength(0);
    } finally {
      h.db.close();
    }
  });
});
