import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { PersistentApprovalStore } from "./approvals.js";
import type { AuditLogger } from "./audit.js";
import type { Principal } from "./auth.js";
import { computeCanonicalArgsHash } from "./canonical.js";
import type { CanonicalUri } from "./entity.js";
import type { StepExecutionResult } from "./operations.js";
import type { DomainDb } from "./storage/db.js";

export type ChangeSetStatus =
  | "draft"
  | "waiting_approval"
  | "running"
  | "completed"
  | "partial_failed"
  | "blocked_unknown"
  | "cancelled";

export type ChangeSetStepOutcome =
  "not_attempted" | "in_flight" | "confirmed" | "rejected" | "unknown";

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
  list(limit?: number): ChangeSetRecord[];
  execute(input: {
    changesetId: string;
    actor: Principal;
    approvalId?: string;
    readPreimage?: (step: ChangeSetStepRecord) => Promise<string>;
    runStep: (step: ChangeSetStepRecord) => Promise<StepExecutionResult>;
  }): Promise<ChangeSetRecord>;
  settleUnknownStep(input: {
    changesetId: string;
    stepId: string;
    resolution: "confirmed" | "rejected";
    actorId: string;
    note?: string;
  }): ChangeSetRecord;
  recoverOnStartup(): { blockedChangeSets: number; unknownSteps: number };
}

interface ChangeSetRow {
  changeset_id: string;
  operation_id: string;
  requester_actor_id: string;
  owner_actor_id: string | null;
  target_scope: string;
  status: ChangeSetStatus;
  preimage_hash: string | null;
  created_at: string;
  updated_at: string;
}

interface ChangeSetStepRow {
  changeset_id: string;
  step_id: string;
  depends_on_json: string;
  operation_id: string;
  target_uri: string;
  idempotency_key: string;
  canonical_args_hash: string;
  expected_preimage_hash: string | null;
  before_json: string | null;
  after_json: string | null;
  outcome: ChangeSetStepOutcome;
  recovery_hint: string | null;
  error_message: string | null;
  updated_at: string;
}

function rowToStep(row: ChangeSetStepRow): ChangeSetStepRecord {
  return {
    changesetId: row.changeset_id,
    stepId: row.step_id,
    dependsOn: JSON.parse(row.depends_on_json) as string[],
    operationId: row.operation_id,
    targetUri: row.target_uri as CanonicalUri,
    idempotencyKey: row.idempotency_key,
    canonicalArgsHash: row.canonical_args_hash,
    expectedPreimageHash: row.expected_preimage_hash,
    before: row.before_json ? JSON.parse(row.before_json) : null,
    after: row.after_json ? JSON.parse(row.after_json) : null,
    outcome: row.outcome,
    recoveryHint: row.recovery_hint,
    errorMessage: row.error_message,
    updatedAt: row.updated_at,
  };
}

/**
 * Durable Outbox and multi-step execution engine for write operations.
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
    const row = domainDb.db
      .prepare("SELECT * FROM changesets WHERE changeset_id = ?")
      .get(changesetId) as unknown as ChangeSetRow | undefined;
    if (!row) return null;
    const stepRows = domainDb.db
      .prepare("SELECT * FROM changeset_steps WHERE changeset_id = ? ORDER BY rowid ASC")
      .all(changesetId) as unknown as ChangeSetStepRow[];
    return {
      changesetId: row.changeset_id,
      operationId: row.operation_id,
      requesterActorId: row.requester_actor_id,
      ownerActorId: row.owner_actor_id,
      targetScope: row.target_scope,
      status: row.status,
      preimageHash: row.preimage_hash,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      steps: stepRows.map(rowToStep),
    };
  };

  const setStatus = (changesetId: string, status: ChangeSetStatus) => {
    domainDb.db
      .prepare("UPDATE changesets SET status = ?, updated_at = ? WHERE changeset_id = ?")
      .run(status, new Date(now()).toISOString(), changesetId);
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
    domainDb.db
      .prepare(
        `UPDATE changeset_steps
         SET outcome = ?, recovery_hint = ?, error_message = ?, updated_at = ?
         WHERE changeset_id = ? AND step_id = ?`,
      )
      .run(
        patch.outcome,
        patch.recoveryHint ?? null,
        patch.errorMessage ?? null,
        new Date(now()).toISOString(),
        changesetId,
        stepId,
      );
  };

  return {
    createDraft: (input) => {
      if (input.steps.length === 0) {
        throw new AppError("BAD_REQUEST", "ChangeSet must contain at least one step");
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

      const changesetId = randomUUID();
      const nowIso = new Date(now()).toISOString();

      domainDb.runTransaction(() => {
        domainDb.db
          .prepare(
            `INSERT INTO changesets (
              changeset_id, operation_id, requester_actor_id, owner_actor_id,
              target_scope, status, preimage_hash, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
          )
          .run(
            changesetId,
            input.operationId,
            input.requesterActorId,
            input.ownerActorId ?? null,
            input.targetScope,
            input.preimageHash ?? null,
            nowIso,
            nowIso,
          );

        const insertStep = domainDb.db.prepare(
          `INSERT INTO changeset_steps (
            changeset_id, step_id, depends_on_json, operation_id, target_uri,
            idempotency_key, canonical_args_hash, expected_preimage_hash,
            before_json, after_json, outcome, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_attempted', ?)`,
        );

        for (const step of input.steps) {
          insertStep.run(
            changesetId,
            step.stepId,
            JSON.stringify(step.dependsOn ?? []),
            step.operationId,
            step.targetUri,
            step.idempotencyKey ?? `${changesetId}:${step.stepId}`,
            computeCanonicalArgsHash(step.args),
            step.expectedPreimageHash ?? null,
            step.before !== undefined ? JSON.stringify(step.before) : null,
            step.after !== undefined ? JSON.stringify(step.after) : null,
            nowIso,
          );
        }
      });

      const created = loadRecord(changesetId);
      if (!created) throw new AppError("INTERNAL", "Failed to load created ChangeSet");
      return created;
    },

    get: loadRecord,

    list: (limit = 50) => {
      const bounded = Math.max(1, Math.min(Math.trunc(limit), 200));
      const rows = domainDb.db
        .prepare("SELECT changeset_id FROM changesets ORDER BY updated_at DESC LIMIT ?")
        .all(bounded) as Array<{ changeset_id: string }>;
      return rows
        .map((r) => loadRecord(r.changeset_id))
        .filter((r): r is ChangeSetRecord => r !== null);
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

      if (approvalId && options.approvals) {
        const approval = options.approvals.get(approvalId);
        if (approval?.status !== "approved") {
          throw new AppError(
            "UNAUTHORIZED",
            "Valid approved record is required to execute ChangeSet",
          );
        }
        if (approval.targetScope !== initial.targetScope) {
          throw new AppError("UNAUTHORIZED", "Approval scope does not match ChangeSet scope");
        }
      }

      setStatus(changesetId, "running");

      const currentSteps = new Map(initial.steps.map((s) => [s.stepId, s]));
      let blockedUnknown = false;

      for (const step of initial.steps) {
        if (step.outcome === "confirmed") continue;
        if (step.outcome === "unknown" || step.outcome === "in_flight") {
          blockedUnknown = true;
          break;
        }
        if (step.outcome === "rejected") continue;

        // Check dependencies before dispatch.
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

        // CAS preimage drift check before executing any write!
        if (readPreimage && step.expectedPreimageHash) {
          const liveHash = await readPreimage(step);
          if (liveHash !== step.expectedPreimageHash) {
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
            continue;
          }
        }

        // Persist `in_flight` BEFORE calling external side effect (Durable Outbox).
        updateStep(changesetId, step.stepId, { outcome: "in_flight" });

        let res: StepExecutionResult;
        try {
          res = await runStep(step);
        } catch (err) {
          res = {
            outcome: "unknown",
            errorMessage: err instanceof Error ? err.message : String(err),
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

      const updated = loadRecord(changesetId);
      if (!updated) throw new AppError("INTERNAL", "Failed to reload ChangeSet");
      return updated;
    },

    settleUnknownStep: ({ changesetId, stepId, resolution, actorId, note }) => {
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
      const nowIso = new Date(now()).toISOString();

      domainDb.runTransaction(() => {
        const inFlight = domainDb.db
          .prepare(
            "SELECT changeset_id, step_id, target_uri FROM changeset_steps WHERE outcome = 'in_flight'",
          )
          .all() as Array<{ changeset_id: string; step_id: string; target_uri: string }>;

        for (const row of inFlight) {
          domainDb.db
            .prepare(
              `UPDATE changeset_steps
               SET outcome = 'unknown',
                   error_message = 'Interrupted during server restart; manual read-only verification required',
                   recovery_hint = ?,
                   updated_at = ?
               WHERE changeset_id = ? AND step_id = ?`,
            )
            .run(`Verify remote state of ${row.target_uri}`, nowIso, row.changeset_id, row.step_id);
          unknownSteps += 1;
          impactedChangeSets.add(row.changeset_id);
        }

        for (const changesetId of impactedChangeSets) {
          domainDb.db
            .prepare(
              "UPDATE changesets SET status = 'blocked_unknown', updated_at = ? WHERE changeset_id = ?",
            )
            .run(nowIso, changesetId);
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
