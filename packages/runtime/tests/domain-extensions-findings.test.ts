import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAuditLogger } from "../src/domain/audit.js";
import { createDatasetStore } from "../src/domain/datasets.js";
import { createExtensionRegistry } from "../src/domain/extensions.js";
import { createFindingStore } from "../src/domain/findings.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("ExtensionRegistry & FindingStore", () => {
  it("rejects executable keys, detects cycles, synthesizes monotonic risk, diffs, and rolls back", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const datasets = createDatasetStore(db);
      datasets.registerDataset({ datasetId: "ds-1" });
      const operations = createOperationRegistry();
      operations.register({
        operationId: "op-prod",
        description: "prod write",
        system: "sys-a",
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        inputSchema: z.object({}),
        preview: async () => ({ targetUris: [], preimageHash: "h", diffs: [], affectedRows: 1 }),
        execute: async () => ({ outcome: "confirmed" }),
      });

      const registry = createExtensionRegistry(db, { datasets, operations, audit });

      // Reject unknown/executable keys via .strict().
      expect(() =>
        registry.saveDraft(
          {
            extensionId: "bad-ext",
            title: "Bad",
            script: "process.exit(1)",
          },
          "alice",
        ),
      ).toThrow(/Invalid ExtensionManifest/i);

      // Cycle detection fails validation.
      const cyclic = registry.saveDraft(
        {
          extensionId: "ext-cycle",
          title: "Cyclic",
          workflows: [
            {
              id: "wf",
              steps: [
                { stepId: "a", operationId: "op-prod", dependsOn: ["b"] },
                { stepId: "b", operationId: "op-prod", dependsOn: ["a"] },
              ],
            },
          ],
        },
        "alice",
      );
      const validatedCycle = registry.validateDraft(cyclic.extensionId, cyclic.version);
      expect(validatedCycle.status).toBe("draft");
      expect(validatedCycle.validationErrors.some((e) => e.includes("cycle"))).toBe(true);

      // Valid v1 -> activate -> v2 -> activate -> diff -> rollback v1!
      const v1 = registry.saveDraft(
        {
          extensionId: "ext-ok",
          title: "Ext v1",
          workflows: [
            {
              id: "wf1",
              steps: [{ stepId: "s1", operationId: "op-prod" }],
            },
          ],
          checks: [
            { id: "c1", title: "Check 1", datasetId: "ds-1", severity: "warning", queryRef: "q1" },
          ],
        },
        "alice",
      );
      const v1Val = registry.validateDraft(v1.extensionId, v1.version);
      expect(v1Val.status).toBe("validated");
      expect(v1Val.synthesizedRiskLevels.wf1).toBe("prod_write");
      expect(registry.activate("ext-ok", 1, "alice").status).toBe("active");

      const v2 = registry.saveDraft(
        {
          extensionId: "ext-ok",
          title: "Ext v2",
          workflows: [{ id: "wf1", steps: [{ stepId: "s1", operationId: "op-prod" }] }],
        },
        "alice",
      );
      registry.validateDraft("ext-ok", v2.version);
      const diff = registry.diffRevisions("ext-ok", 1, 2);
      expect(diff.some((d) => d.section === "title")).toBe(true);
      expect(diff.some((d) => d.section === "checks")).toBe(true);
      registry.activate("ext-ok", 2, "alice");

      const rolledBack = registry.rollback("ext-ok", 1, "alice");
      expect(rolledBack.version).toBe(1);
      expect(rolledBack.status).toBe("active");

      // Single-extension runtime failure auto-disables only that extension.
      const isolated = await registry.runIsolated("ext-ok", "system", async () => {
        throw new Error("check exploded");
      });
      expect(isolated.ok).toBe(false);
      expect(registry.listActive()).toEqual([]);

      // Re-validates references on activate and supports owner cleanup + RBAC + active glossary.
      const viewer = {
        kind: "user" as const,
        actorId: "bob",
        displayName: "Bob",
        roles: ["operator" as const],
        scopes: ["scope-a"],
        authMode: "local" as const,
      };
      const teamDraft = registry.saveDraft(
        {
          extensionId: "ext-team",
          title: "Team Ext",
          scope: "team",
          glossary: [
            {
              term: "Alpha\u202e",
              aliases: ["A1"],
              definition: "Primary release track\nline2",
            },
          ],
          workflows: [{ id: "wf-team", steps: [{ stepId: "s1", operationId: "op-owned" }] }],
        },
        "alice",
      );
      operations.register(
        {
          operationId: "op-owned",
          description: "owned",
          system: "sys-a",
          declaredRiskLevel: "read",
          hasWrites: false,
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "h", diffs: [], affectedRows: 0 }),
          execute: async () => ({ outcome: "confirmed" }),
        },
        { ownerId: "pkg-owned" },
      );
      expect(registry.validateDraft("ext-team", teamDraft.version).status).toBe("validated");

      // Non-approver cannot activate team-scoped extension.
      expect(() => registry.activate("ext-team", 1, "bob", viewer)).toThrow(/approver/i);

      // Approver can activate when refs still exist, exposing sanitized glossary.
      const approver = {
        ...viewer,
        actorId: "carol",
        displayName: "Carol",
        roles: ["approver" as const],
      };
      expect(registry.activate("ext-team", 1, "carol", approver).status).toBe("active");
      expect(registry.getActiveGlossary()).toEqual([
        {
          extensionId: "ext-team",
          term: "Alpha",
          aliases: ["A1"],
          definition: "Primary release track line2",
        },
      ]);
      expect(registry.disable("ext-team", "carol", approver)).toBe(true);
      expect(registry.getActiveGlossary()).toEqual([]);

      // Unregistering the referenced operation blocks re-activation via re-validation.
      expect(operations.unregisterByOwner("pkg-owned")).toBe(1);
      expect(() => registry.activate("ext-team", 1, "carol", approver)).toThrow(/re-validation/i);
    } finally {
      db.close();
    }
  });

  it("deduplicates findings and records status transitions", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const findings = createFindingStore(db, { audit });
      const f1 = findings.upsert({
        extensionId: "ext-1",
        checkId: "chk-1",
        entityUri: "sys-a:p1:Item/1",
        severity: "warning",
        summary: "Drift detected",
        dedupeKey: "ext-1:chk-1:item-1",
      });
      const f2 = findings.upsert({
        extensionId: "ext-1",
        checkId: "chk-1",
        entityUri: "sys-a:p1:Item/1",
        severity: "critical",
        summary: "Drift escalated",
        dedupeKey: "ext-1:chk-1:item-1",
      });
      expect(f2.findingId).toBe(f1.findingId);
      expect(f2.severity).toBe("critical");

      const acked = findings.transitionStatus({
        findingId: f1.findingId,
        status: "ack",
        actorId: "alice",
      });
      expect(acked.status).toBe("ack");
    } finally {
      db.close();
    }
  });
});
