import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { DEFAULT_RUN_LIST_LIMIT, MAX_RUN_LIST_LIMIT } from "../constants.js";
import { AppError, toErrorMessage } from "../errors.js";
import type { CanonicalUri, ChangeSetStatus, ChangeSetStepOutcome } from "../types/primitives.js";
import { clampLimit, nowIso, parseJsonOrNull } from "../utils.js";
import { assertApprovalUsable, type PersistentApprovalStore } from "./approvals.js";
import type { AuditLogger } from "./audit.js";
import { hasRole, type Principal } from "./auth.js";
import { computeCanonicalArgsHash } from "./canonical.js";
import type { StepExecutionResult } from "./operations.js";
import type { DomainDb } from "./storage/db.js";
import { changesetSteps, changesets } from "./storage/schema/index.js";

export interface ChangeSetStepInput {
  stepId: string;
  dependsOn?: string[];
  operationId: string;
  targetUri: CanonicalUri;
  idempotencyKey?: string;
  args: unknown;
  expectedPreimageHash?: string;
  before?: unknown;
  after?: unknown;
}

export function singleWriteDraft(input: {
  operationId: string;
  actor: Principal;
  targetScope: string;
  targetUri: CanonicalUri;
  args: unknown;
  preimageHash: string;
  idempotencyKey?: string;
}): Parameters<ChangeSetEngine["createDraft"]>[0] {
  const { operationId, actor, targetScope, targetUri, args, preimageHash, idempotencyKey } = input;
  return {
    operationId,
    requesterActorId: actor.actorId,
    ownerActorId: actor.kind === "scheduler" ? actor.ownerActorId : undefined,
    targetScope,
    preimageHash,
    steps: [
      {
        stepId: "apply",
        operationId,
        targetUri,
        idempotencyKey,
        args,
        after: args,
        expectedPreimageHash: preimageHash,
      },
    ],
  };
}

export interface ChangeSetStepRecord {
  changesetId: string;
  stepId: string;
  dependsOn: string[];
  operationId: string;
  targetUri: CanonicalUri;
  idempotencyKey: string;
  canonicalArgsHash: string;
  expectedPreimageHash: string | null;
  before: unknown;
  after: unknown;
  outcome: ChangeSetStepOutcome;
  recoveryHint: string | null;
  errorMessage: string | null;
  updatedAt: string;
}

export interface ChangeSetRecord {
  changesetId: string;
  operationId: string;
  requesterActorId: string;
  ownerActorId: string | null;
  targetScope: string;
  status: ChangeSetStatus;
  preimageHash: string | null;
  createdAt: string;
  updatedAt: string;
  steps: ChangeSetStepRecord[];
}

export interface ChangeSetEngine {
  createDraft(input: {
    operationId: string;
    requesterActorId: string;
    ownerActorId?: string;
    targetScope: string;
    preimageHash?: string;
    steps: ChangeSetStepInput[];
  }): ChangeSetRecord;
  get(changesetId: string): ChangeSetRecord | null;
  latestAttempt(
    key: string,
  ): { key: string; outcome: ChangeSetStepOutcome; status: ChangeSetStatus } | null;
  list(limit?: number): ChangeSetRecord[];
  execute(input: {
    changesetId: string;
    actor: Principal;
    approvalId?: string;
    readPreimage?: (step: ChangeSetStepRecord) => Promise<string | null>;
    runStep: (step: ChangeSetStepRecord) => Promise<StepExecutionResult>;
  }): Promise<ChangeSetRecord & { preimageConflicts: string[] }>;
  settleUnknownStep(input: {
    changesetId: string;
    stepId: string;
    resolution: "confirmed" | "rejected";
    actorId: string;
    actor?: Principal;
    note?: string;
  }): ChangeSetRecord;
  recoverOnStartup(): { blockedChangeSets: number; unknownSteps: number };
}

type ChangeSetStepRow = typeof changesetSteps.$inferSelect;

function rowToStep(row: ChangeSetStepRow): ChangeSetStepRecord {
  return {
    changesetId: row.changesetId,
    stepId: row.stepId,
    dependsOn: parseJsonOrNull<string[]>(row.dependsOnJson) ?? [],
    operationId: row.operationId,
    targetUri: row.targetUri as CanonicalUri,
    idempotencyKey: row.idempotencyKey,
    canonicalArgsHash: row.canonicalArgsHash,
    expectedPreimageHash: row.expectedPreimageHash,
    before: parseJsonOrNull<unknown>(row.beforeJson),
    after: parseJsonOrNull<unknown>(row.afterJson),
    outcome: row.outcome,
    recoveryHint: row.recoveryHint,
    errorMessage: row.errorMessage,
    updatedAt: row.updatedAt,
  };
}

function topoSortSteps<T extends { stepId: string; dependsOn: string[] }>(
  steps: readonly T[],
): T[] {
  const byId = new Map(steps.map((s) => [s.stepId, s]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: T[] = [];

  const visit = (step: T) => {
    if (visited.has(step.stepId)) return;
    if (visiting.has(step.stepId)) {
      throw new AppError("BAD_REQUEST", `ChangeSet step dependency cycle at "${step.stepId}"`);
    }
    visiting.add(step.stepId);
    for (const depId of step.dependsOn) {
      const dep = byId.get(depId);
      if (dep) visit(dep);
    }
    visiting.delete(step.stepId);
    visited.add(step.stepId);
    ordered.push(step);
  };

  for (const step of steps) {
    visit(step);
  }
  return ordered;
}

/**
 * Durable Outbox and multi-step execution engine for write operations via Drizzle ORM.
 * Guarantees:
 * - Persists `in_flight` BEFORE dispatching any step so crashes become `unknown`.
 * - Verifies `expectedPreimageHash` (CAS) before execution and marks approval `superseded` on drift.
 * - Any `unknown` step immediately halts downstream dependent steps (`blocked_unknown`) and forbids auto-replay.
 */
export function createChangeSetEngine(
  domainDb: DomainDb,
  options: { approvals?: PersistentApprovalStore; audit?: AuditLogger; now?: () => number } = {},
): ChangeSetEngine {
  const now = options.now ?? (() => Date.now());

  const loadRecord = (changesetId: string): ChangeSetRecord | null => {
    const row = domainDb.orm
      .select()
      .from(changesets)
      .where(eq(changesets.changesetId, changesetId))
      .get();
    if (!row) return null;
    const stepRows = domainDb.orm
      .select()
      .from(changesetSteps)
      .where(eq(changesetSteps.changesetId, changesetId))
      .orderBy(asc(sql`rowid`))
      .all();
    return {
      changesetId: row.changesetId,
      operationId: row.operationId,
      requesterActorId: row.requesterActorId,
      ownerActorId: row.ownerActorId,
      targetScope: row.targetScope,
      status: row.status,
      preimageHash: row.preimageHash,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      steps: stepRows.map(rowToStep),
    };
  };

  const setStatus = (changesetId: string, status: ChangeSetStatus) => {
    domainDb.orm
      .update(changesets)
      .set({ status, updatedAt: nowIso(now) })
      .where(eq(changesets.changesetId, changesetId))
      .run();
  };

  const deriveStatusFromSteps = (steps: ChangeSetStepRecord[]): ChangeSetStatus => {
    if (steps.some((s) => s.outcome === "unknown" || s.outcome === "in_flight")) {
      return "blocked_unknown";
    }
    if (steps.every((s) => s.outcome === "confirmed")) {
      return "completed";
    }
    if (steps.some((s) => s.outcome === "rejected")) {
      return "partial_failed";
    }
    return "draft";
  };

  const updateStep = (
    changesetId: string,
    stepId: string,
    patch: {
      outcome: ChangeSetStepOutcome;
      recoveryHint?: string | null;
      errorMessage?: string | null;
    },
  ) => {
    domainDb.orm
      .update(changesetSteps)
      .set({
        outcome: patch.outcome,
        recoveryHint: patch.recoveryHint ?? null,
        errorMessage: patch.errorMessage ?? null,
        updatedAt: nowIso(now),
      })
      .where(and(eq(changesetSteps.changesetId, changesetId), eq(changesetSteps.stepId, stepId)))
      .run();
  };

  return {
    createDraft: (input) => {
      if (input.steps.length === 0) {
        throw new AppError("BAD_REQUEST", "ChangeSet must contain at least one step");
      }
      // Resume a single pre-dispatch reservation after a failed remote read or restart.
      // Never reuse a key whose step has already reached the external operation.
      const single = input.steps.length === 1 ? input.steps[0] : undefined;
      if (single?.idempotencyKey) {
        const existing = domainDb.orm
          .select()
          .from(changesetSteps)
          .where(eq(changesetSteps.idempotencyKey, single.idempotencyKey))
          .get();
        if (existing) {
          const draft = loadRecord(existing.changesetId);
          if (
            draft?.status === "draft" &&
            draft.steps.length === 1 &&
            existing.outcome === "not_attempted" &&
            draft.requesterActorId === input.requesterActorId &&
            draft.targetScope === input.targetScope &&
            draft.operationId === input.operationId &&
            existing.stepId === single.stepId &&
            existing.operationId === single.operationId &&
            existing.targetUri === single.targetUri &&
            existing.expectedPreimageHash === (single.expectedPreimageHash ?? null) &&
            existing.canonicalArgsHash === computeCanonicalArgsHash(single.args)
          )
            return draft;
          throw new AppError("CONFLICT", "Step idempotency key already used");
        }
      }
      const stepIds = new Set<string>();
      for (const step of input.steps) {
        if (stepIds.has(step.stepId)) {
          throw new AppError("BAD_REQUEST", `Duplicate stepId "${step.stepId}"`);
        }
        stepIds.add(step.stepId);
      }
      for (const step of input.steps) {
        for (const dep of step.dependsOn ?? []) {
          if (!stepIds.has(dep)) {
            throw new AppError(
              "BAD_REQUEST",
              `Step "${step.stepId}" depends on unknown step "${dep}"`,
            );
          }
        }
      }
      // Validate DAG acyclicity up front before writing to SQLite.
      topoSortSteps(input.steps.map((s) => ({ stepId: s.stepId, dependsOn: s.dependsOn ?? [] })));

      const changesetId = randomUUID();
      const createdIso = nowIso(now);

      domainDb.runTransaction(() => {
        domainDb.orm
          .insert(changesets)
          .values({
            changesetId,
            operationId: input.operationId,
            requesterActorId: input.requesterActorId,
            ownerActorId: input.ownerActorId ?? null,
            targetScope: input.targetScope,
            status: "draft",
            preimageHash: input.preimageHash ?? null,
            createdAt: createdIso,
            updatedAt: createdIso,
          })
          .run();

        domainDb.orm
          .insert(changesetSteps)
          .values(
            input.steps.map((step) => ({
              changesetId,
              stepId: step.stepId,
              dependsOnJson: JSON.stringify(step.dependsOn ?? []),
              operationId: step.operationId,
              targetUri: step.targetUri,
              idempotencyKey: step.idempotencyKey ?? `${changesetId}:${step.stepId}`,
              canonicalArgsHash: computeCanonicalArgsHash(step.args),
              expectedPreimageHash: step.expectedPreimageHash ?? null,
              beforeJson: step.before !== undefined ? JSON.stringify(step.before) : null,
              afterJson: step.after !== undefined ? JSON.stringify(step.after) : null,
              outcome: "not_attempted" as const,
              updatedAt: createdIso,
            })),
          )
          .run();
      });

      const created = loadRecord(changesetId);
      if (!created) throw new AppError("INTERNAL", "Failed to load created ChangeSet");
      return created;
    },

    get: loadRecord,
    // The first reservation uses the entry key. Subsequent attempts add a
    // fixed-width ordinal, so the unique index also orders them across restarts.
    latestAttempt: (key) =>
      domainDb.orm
        .select({
          key: changesetSteps.idempotencyKey,
          outcome: changesetSteps.outcome,
          status: changesets.status,
        })
        .from(changesetSteps)
        .innerJoin(changesets, eq(changesets.changesetId, changesetSteps.changesetId))
        .where(
          and(
            gte(changesetSteps.idempotencyKey, key),
            lte(changesetSteps.idempotencyKey, `${key}:999999999`),
          ),
        )
        .orderBy(desc(changesetSteps.idempotencyKey))
        .limit(1)
        .get() ?? null,

    list: (limit = DEFAULT_RUN_LIST_LIMIT) => {
      const bounded = clampLimit(limit, DEFAULT_RUN_LIST_LIMIT, MAX_RUN_LIST_LIMIT);
      const headerRows = domainDb.orm
        .select()
        .from(changesets)
        .orderBy(desc(changesets.updatedAt))
        .limit(bounded)
        .all();
      if (headerRows.length === 0) return [];
      const ids = headerRows.map((r) => r.changesetId);
      const stepRows = domainDb.orm
        .select()
        .from(changesetSteps)
        .where(inArray(changesetSteps.changesetId, ids))
        .orderBy(asc(sql`rowid`))
        .all();
      const stepsById = new Map<string, ChangeSetStepRecord[]>();
      for (const stepRow of stepRows) {
        const list = stepsById.get(stepRow.changesetId) ?? [];
        list.push(rowToStep(stepRow));
        stepsById.set(stepRow.changesetId, list);
      }
      return headerRows.map((row) => ({
        changesetId: row.changesetId,
        operationId: row.operationId,
        requesterActorId: row.requesterActorId,
        ownerActorId: row.ownerActorId,
        targetScope: row.targetScope,
        status: row.status,
        preimageHash: row.preimageHash,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        steps: stepsById.get(row.changesetId) ?? [],
      }));
    },

    execute: async ({ changesetId, actor, approvalId, readPreimage, runStep }) => {
      const initial = loadRecord(changesetId);
      if (!initial) {
        throw new AppError("NOT_FOUND", `ChangeSet not found: ${changesetId}`);
      }
      if (initial.status === "blocked_unknown") {
        throw new AppError(
          "CONFLICT",
          `ChangeSet "${changesetId}" is blocked on an unknown write outcome and cannot auto-replay`,
        );
      }

      const verifyApproval = () => {
        if (!approvalId) return;
        if (!options.approvals) throw new AppError("UNAUTHORIZED", "Approval store unavailable");
        assertApprovalUsable(options.approvals, approvalId, {
          targetScope: initial.targetScope,
          changesetId,
          canonicalArgsHash:
            initial.steps.length === 1 && initial.steps[0]
              ? initial.steps[0].canonicalArgsHash
              : undefined,
          nowMs: now(),
        });
      };
      verifyApproval();

      // Claim before the first await. Never hold a database transaction over remote reads.
      const claim = domainDb.orm
        .update(changesets)
        .set({ status: "running", updatedAt: nowIso(now) })
        .where(
          and(
            eq(changesets.changesetId, changesetId),
            inArray(changesets.status, ["draft", "partial_failed"]),
          ),
        )
        .run();
      if (!claim.changes) {
        if (initial.status === "completed") return { ...initial, preimageConflicts: [] };
        throw new AppError("CONFLICT", "ChangeSet is already running or unavailable");
      }
      const preimageConflicts: string[] = [];

      const orderedSteps = topoSortSteps(initial.steps);
      const currentSteps = new Map(orderedSteps.map((s) => [s.stepId, s]));
      let blockedUnknown = false;

      for (const step of orderedSteps) {
        if (step.outcome === "confirmed") continue;
        if (step.outcome === "unknown" || step.outcome === "in_flight") {
          blockedUnknown = true;
          break;
        }
        if (step.outcome === "rejected") continue;

        const depsSatisfied = step.dependsOn.every(
          (depId) => currentSteps.get(depId)?.outcome === "confirmed",
        );
        if (!depsSatisfied) {
          const depUnknown = step.dependsOn.some((depId) => {
            const out = currentSteps.get(depId)?.outcome;
            return out === "unknown" || out === "in_flight";
          });
          if (depUnknown) {
            blockedUnknown = true;
          }
          continue;
        }

        if (readPreimage && step.expectedPreimageHash !== null) {
          let liveHash: string | null;
          try {
            liveHash = await readPreimage(step);
          } catch (err) {
            setStatus(changesetId, deriveStatusFromSteps([...currentSteps.values()]));
            throw err;
          }
          if (liveHash !== step.expectedPreimageHash) {
            preimageConflicts.push(step.stepId);
            if (approvalId && options.approvals) {
              options.approvals.markSuperseded(
                approvalId,
                `Remote state drifted before step "${step.stepId}"`,
              );
            }
            updateStep(changesetId, step.stepId, {
              outcome: "rejected",
              errorMessage: "Preimage hash mismatch (remote state changed after preview)",
            });
            currentSteps.set(step.stepId, { ...step, outcome: "rejected" });
            options.audit?.record({
              actorId: actor.actorId,
              action: "changeset.cas_rejected",
              targetUri: step.targetUri,
              outcome: "denied",
              detail: { changesetId, stepId: step.stepId },
            });
            if (approvalId) break;
            continue;
          }
        }

        // Remote reads and earlier steps may outlive the original authorization.
        try {
          verifyApproval();
        } catch (error) {
          if (!(error instanceof AppError)) {
            setStatus(changesetId, deriveStatusFromSteps([...currentSteps.values()]));
            throw error;
          }
          updateStep(changesetId, step.stepId, {
            outcome: "rejected",
            errorMessage: error.message,
          });
          currentSteps.set(step.stepId, { ...step, outcome: "rejected" });
          options.audit?.record({
            actorId: actor.actorId,
            action: "changeset.authorization_expired",
            targetUri: step.targetUri,
            outcome: "denied",
            detail: { changesetId, stepId: step.stepId },
          });
          break;
        }
        updateStep(changesetId, step.stepId, { outcome: "in_flight" });

        let res: StepExecutionResult;
        try {
          res = await runStep(step);
        } catch (err) {
          res = {
            outcome: "unknown",
            errorMessage: toErrorMessage(err, String(err)),
            recoveryHint: `Verify remote state of ${step.targetUri} read-only before retrying`,
          };
        }

        updateStep(changesetId, step.stepId, {
          outcome: res.outcome,
          recoveryHint: res.recoveryHint ?? null,
          errorMessage: res.errorMessage ?? null,
        });
        currentSteps.set(step.stepId, { ...step, outcome: res.outcome });

        options.audit?.record({
          actorId: actor.actorId,
          ownerActorId: actor.kind === "scheduler" ? actor.ownerActorId : undefined,
          grantId: actor.kind === "scheduler" ? (actor.grantId ?? undefined) : undefined,
          action: "changeset.step",
          targetUri: step.targetUri,
          outcome:
            res.outcome === "confirmed" ? "ok" : res.outcome === "rejected" ? "denied" : "unknown",
          detail: { changesetId, stepId: step.stepId },
        });

        if (res.outcome === "unknown") {
          blockedUnknown = true;
          break;
        }
      }

      const finalStatus = blockedUnknown
        ? "blocked_unknown"
        : deriveStatusFromSteps([...currentSteps.values()]);
      setStatus(changesetId, finalStatus);

      if (finalStatus === "completed" && approvalId && options.approvals) {
        options.approvals.markSuperseded(approvalId, `Consumed by ChangeSet "${changesetId}"`);
      }

      const updated = loadRecord(changesetId);
      if (!updated) throw new AppError("INTERNAL", "Failed to reload ChangeSet");
      return { ...updated, preimageConflicts };
    },

    settleUnknownStep: ({ changesetId, stepId, resolution, actorId, actor, note }) => {
      if (actor && !hasRole(actor, "approver")) {
        throw new AppError(
          "UNAUTHORIZED",
          'Role "approver" is required to settle unknown ChangeSet steps',
        );
      }
      return domainDb.runTransaction(() => {
        const record = loadRecord(changesetId);
        if (!record) throw new AppError("NOT_FOUND", `ChangeSet not found: ${changesetId}`);
        const step = record.steps.find((s) => s.stepId === stepId);
        if (!step) throw new AppError("NOT_FOUND", `Step "${stepId}" not found`);
        if (step.outcome !== "unknown") {
          throw new AppError("CONFLICT", `Step "${stepId}" is "${step.outcome}", not "unknown"`);
        }

        updateStep(changesetId, stepId, {
          outcome: resolution,
          errorMessage: note ?? null,
          recoveryHint: null,
        });
        const nextSteps = record.steps.map((s) =>
          s.stepId === stepId ? { ...s, outcome: resolution } : s,
        );
        const nextStatus = deriveStatusFromSteps(nextSteps);
        setStatus(changesetId, nextStatus);

        options.audit?.record({
          actorId,
          action: "changeset.settle_unknown",
          targetUri: step.targetUri,
          outcome: "ok",
          detail: { changesetId, stepId, resolution, note },
        });

        const reloaded = loadRecord(changesetId);
        if (!reloaded) throw new AppError("INTERNAL", "Failed to reload ChangeSet");
        return reloaded;
      });
    },

    recoverOnStartup: () => {
      let unknownSteps = 0;
      const impactedChangeSets = new Set<string>();
      const currentIso = nowIso(now);

      domainDb.runTransaction(() => {
        const inFlight = domainDb.orm
          .select({
            changesetId: changesetSteps.changesetId,
            stepId: changesetSteps.stepId,
            targetUri: changesetSteps.targetUri,
          })
          .from(changesetSteps)
          .where(eq(changesetSteps.outcome, "in_flight"))
          .all();

        for (const row of inFlight) {
          domainDb.orm
            .update(changesetSteps)
            .set({
              outcome: "unknown",
              errorMessage:
                "Interrupted during runtime restart; manual read-only verification required",
              recoveryHint: `Verify remote state of ${row.targetUri}`,
              updatedAt: currentIso,
            })
            .where(
              and(
                eq(changesetSteps.changesetId, row.changesetId),
                eq(changesetSteps.stepId, row.stepId),
              ),
            )
            .run();
          unknownSteps += 1;
          impactedChangeSets.add(row.changesetId);
        }

        // A process can stop between claiming a set and dispatching its next step.
        for (const row of domainDb.orm
          .select({ id: changesets.changesetId })
          .from(changesets)
          .where(eq(changesets.status, "running"))
          .all()) {
          const record = loadRecord(row.id);
          if (record) setStatus(row.id, deriveStatusFromSteps(record.steps));
        }
        for (const changesetId of impactedChangeSets) {
          domainDb.orm
            .update(changesets)
            .set({ status: "blocked_unknown", updatedAt: currentIso })
            .where(eq(changesets.changesetId, changesetId))
            .run();
          options.audit?.record({
            actorId: "system",
            action: "changeset.recover",
            targetUri: `coco:changeset:${changesetId}`,
            outcome: "unknown",
          });
        }
      });

      return { blockedChangeSets: impactedChangeSets.size, unknownSteps };
    },
  };
}
