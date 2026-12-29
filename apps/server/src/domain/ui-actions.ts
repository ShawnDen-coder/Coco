import { and, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import type { CanonicalUri, UiActionStatus } from "../types/primitives.js";
import { nowIso, parseJsonOrNull } from "../utils.js";
import type { PersistentApprovalStore } from "./approvals.js";
import { hasRole, type UserPrincipal } from "./auth.js";
import { computeCanonicalArgsHash, isRiskAtMost } from "./canonical.js";
import type { ChangeSetEngine } from "./changesets.js";
import type { ContextReceiptStore } from "./context-receipts.js";
import type { OperationRegistry, StepExecutionResult } from "./operations.js";
import type { DomainDb } from "./storage/db.js";
import { uiActionStates } from "./storage/schema.js";

export interface UiActionStateRecord {
  sessionId: string;
  actionId: string;
  actionType: string;
  cardId: string | null;
  operationId: string | null;
  changesetId: string | null;
  approvalId: string | null;
  entityUris: string[];
  expectedPreimageHash: string | null;
  status: UiActionStatus;
  result: unknown;
  updatedAt: string;
}

export interface UiActionHandlerDef<TParams = unknown> {
  actionType: string;
  paramsSchema: z.ZodType<TParams>;
  execute(input: {
    params: TParams;
    actor: UserPrincipal;
    sessionId: string;
    actionId: string;
  }): Promise<unknown>;
}

export interface ExecuteUiActionInput {
  sessionId: string;
  actionId: string;
  actionType: string;
  cardId?: string;
  operationId?: string;
  targetScope?: string;
  entityUris?: string[];
  expectedPreimageHash?: string;
  approvalId?: string;
  label?: string;
  params: unknown;
  actor: UserPrincipal;
}

export interface EntityInvalidationEvent {
  sessionId: string;
  entityUris: string[];
  newPreimageHash?: string;
  sourceActionId: string;
  reason: string;
}

export interface UiActionRegistryOptions {
  operations?: OperationRegistry;
  changesets?: ChangeSetEngine;
  approvals?: PersistentApprovalStore;
  receipts?: ContextReceiptStore;
  onStateChanged?: (record: UiActionStateRecord) => void;
  onEntitiesInvalidated?: (event: EntityInvalidationEvent) => void;
}

export interface UiActionRegistry {
  register<TParams>(def: UiActionHandlerDef<TParams>, options?: { ownerId?: string }): void;
  unregister(actionType: string): boolean;
  unregisterByOwner(ownerId: string): number;
  has(actionType: string): boolean;
  execute(input: ExecuteUiActionInput): Promise<UiActionStateRecord>;
  verifyUnknown(input: {
    sessionId: string;
    actionId: string;
    targetScope?: string;
    actor: UserPrincipal;
  }): Promise<UiActionStateRecord>;
  markApprovalDenied(approvalId: string, reason?: string): number;
  listStates(sessionId: string): UiActionStateRecord[];
  recoverOnStartup(): number;
}

type UiActionStateRow = typeof uiActionStates.$inferSelect;

function parseEntityUris(raw: string | null): string[] {
  const parsed = parseJsonOrNull<unknown>(raw);
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
}

function rowToState(row: UiActionStateRow): UiActionStateRecord {
  return {
    sessionId: row.sessionId,
    actionId: row.actionId,
    actionType: row.actionType,
    cardId: row.cardId,
    operationId: row.operationId,
    changesetId: row.changesetId,
    approvalId: row.approvalId,
    entityUris: parseEntityUris(row.entityUrisJson),
    expectedPreimageHash: row.expectedPreimageHash,
    status: row.status,
    result: parseJsonOrNull<unknown>(row.resultJson),
    updatedAt: row.updatedAt,
  };
}

function normalizeScope(scope?: string, system?: string): string {
  const trimmed = scope?.trim();
  if (trimmed) return trimmed;
  return system?.trim() || "default";
}

function isCanonicalUri(value: string): value is CanonicalUri {
  const firstColon = value.indexOf(":");
  const secondColon = firstColon === -1 ? -1 : value.indexOf(":", firstColon + 1);
  const slash = value.indexOf("/");
  return firstColon > 0 && secondColon > firstColon + 1 && slash > secondColon + 1;
}

function toCanonicalUri(value: string, fallbackSystem: string): CanonicalUri {
  if (isCanonicalUri(value)) return value;
  return `coco:${fallbackSystem}:entity/${value}`;
}

/**
 * Unified, idempotent registry for deterministic `ui_action` RPC calls.
 *
 * When backed by `operations` + `changesets` + `approvals`:
 * - Enforces `(sessionId, actionId)` idempotency and payload `requestHash` anti-tampering.
 * - Routes high-risk writes (`prod_write` / `destructive`) through server-computed diffs
 *   and persistent approvals bound to `canonicalArgsHash`.
 * - Verifies `expectedPreimageHash` (CAS) and persists `in_flight` BEFORE dispatching so
 *   crashes or ambiguous failures become `unknown` (never auto-replayed).
 * - Emits UI invalidations and merges lightweight `ContextReceipt` summaries for the Agent.
 */
export function createUiActionRegistry(
  domainDb: DomainDb,
  options: UiActionRegistryOptions = {},
): UiActionRegistry {
  const legacyHandlers = new Map<string, UiActionHandlerDef>();
  const legacyOwners = new Map<string, string>();

  const getRow = (sessionId: string, actionId: string): UiActionStateRow | undefined =>
    domainDb.orm
      .select()
      .from(uiActionStates)
      .where(and(eq(uiActionStates.sessionId, sessionId), eq(uiActionStates.actionId, actionId)))
      .get();

  const upsertState = (input: {
    sessionId: string;
    actionId: string;
    actionType: string;
    cardId?: string | null;
    operationId?: string | null;
    requestHash?: string | null;
    changesetId?: string | null;
    approvalId?: string | null;
    entityUris?: string[];
    expectedPreimageHash?: string | null;
    status: UiActionStatus;
    result: unknown;
  }): UiActionStateRecord => {
    const updatedAt = nowIso();
    const resultJson = input.result !== undefined ? JSON.stringify(input.result) : null;
    const entityUrisJson = input.entityUris !== undefined ? JSON.stringify(input.entityUris) : null;

    domainDb.orm
      .insert(uiActionStates)
      .values({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId ?? null,
        operationId: input.operationId ?? null,
        requestHash: input.requestHash ?? null,
        changesetId: input.changesetId ?? null,
        approvalId: input.approvalId ?? null,
        entityUrisJson,
        expectedPreimageHash: input.expectedPreimageHash ?? null,
        status: input.status,
        resultJson,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: [uiActionStates.sessionId, uiActionStates.actionId],
        set: {
          actionType: input.actionType,
          cardId: input.cardId ?? null,
          operationId: input.operationId ?? null,
          requestHash: input.requestHash ?? null,
          changesetId: input.changesetId ?? null,
          approvalId: input.approvalId ?? null,
          entityUrisJson,
          expectedPreimageHash: input.expectedPreimageHash ?? null,
          status: input.status,
          resultJson,
          updatedAt,
        },
      })
      .run();

    const record: UiActionStateRecord = {
      sessionId: input.sessionId,
      actionId: input.actionId,
      actionType: input.actionType,
      cardId: input.cardId ?? null,
      operationId: input.operationId ?? null,
      changesetId: input.changesetId ?? null,
      approvalId: input.approvalId ?? null,
      entityUris: input.entityUris ?? [],
      expectedPreimageHash: input.expectedPreimageHash ?? null,
      status: input.status,
      result: input.result ?? null,
      updatedAt,
    };
    options.onStateChanged?.(record);
    return record;
  };

  const recordOutcomeEffects = (input: {
    sessionId: string;
    actionId: string;
    entityUris: string[];
    summary: string;
    outcome: "applied" | "conflict" | "rejected" | "unknown";
    newPreimageHash?: string;
    invalidateEntities?: boolean;
    reason?: string;
  }) => {
    options.receipts?.record({
      sessionId: input.sessionId,
      actionId: input.actionId,
      entityUris: input.entityUris,
      summary: input.summary,
      outcome: input.outcome,
      newPreimageHash: input.newPreimageHash,
    });
    if (input.invalidateEntities && input.entityUris.length > 0) {
      options.onEntitiesInvalidated?.({
        sessionId: input.sessionId,
        entityUris: input.entityUris,
        newPreimageHash: input.newPreimageHash,
        sourceActionId: input.actionId,
        reason: input.reason ?? input.outcome,
      });
    }
  };

  const executeOperation = async (input: ExecuteUiActionInput): Promise<UiActionStateRecord> => {
    const operations = options.operations;
    const opId = input.operationId ?? input.actionType;
    const def = operations?.get(opId);
    if (!operations || !def) {
      throw new AppError("BAD_REQUEST", `UI action "${opId}" is not allowlisted`);
    }

    const requestUris = input.entityUris ?? [];
    const requestHash = computeCanonicalArgsHash({
      actionType: input.actionType,
      operationId: opId,
      params: input.params ?? {},
      entityUris: requestUris,
      expectedPreimageHash: input.expectedPreimageHash ?? null,
    });

    // Atomically reserve `(sessionId, actionId)` before awaiting `preview()` to prevent
    // concurrent double-click races from creating duplicate approvals or ChangeSets.
    const reservation = domainDb.runTransaction(
      (): { existing?: UiActionStateRecord; previousRow?: UiActionStateRow } => {
        const currentRow = getRow(input.sessionId, input.actionId);
        if (currentRow) {
          if (currentRow.requestHash && currentRow.requestHash !== requestHash) {
            throw new AppError(
              "CONFLICT",
              `UI action "${input.actionId}" was already submitted with different parameters`,
            );
          }
          if (currentRow.status === "needs_approval") {
            if (!input.approvalId) {
              return { existing: rowToState(currentRow) };
            }
            if (currentRow.approvalId && currentRow.approvalId !== input.approvalId) {
              throw new AppError(
                "CONFLICT",
                `Approval "${input.approvalId}" does not match pending UI action "${input.actionId}"`,
              );
            }
          } else if (
            currentRow.status === "pending" ||
            currentRow.status === "in_flight" ||
            currentRow.status === "applied" ||
            currentRow.status === "unknown"
          ) {
            // Idempotent guard: never re-run active, completed, or ambiguous actions.
            return { existing: rowToState(currentRow) };
          }
        }
        upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          operationId: opId,
          requestHash,
          approvalId: input.approvalId ?? currentRow?.approvalId,
          entityUris: requestUris,
          expectedPreimageHash: input.expectedPreimageHash ?? null,
          status: "pending",
          result: null,
        });
        return { previousRow: currentRow };
      },
    );

    if (reservation.existing) {
      return reservation.existing;
    }
    const existingRow = reservation.previousRow;

    const targetScope = normalizeScope(input.targetScope, def.system);
    const callCtx = { principal: input.actor, scope: targetScope };
    let preview: Awaited<ReturnType<OperationRegistry["preview"]>>;
    try {
      preview = await operations.preview(opId, input.params ?? {}, callCtx);
    } catch (err) {
      upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        approvalId: input.approvalId ?? existingRow?.approvalId,
        entityUris: requestUris,
        expectedPreimageHash: input.expectedPreimageHash ?? null,
        status: "failed",
        result: { error: toErrorMessage(err, String(err)) },
      });
      throw err;
    }
    const resolvedEntityUris = [
      ...new Set([...requestUris, ...preview.targetUris.map((u) => String(u))]),
    ];

    if (
      def.hasWrites &&
      input.expectedPreimageHash &&
      preview.preimageHash !== input.expectedPreimageHash
    ) {
      if (input.approvalId && options.approvals) {
        options.approvals.markSuperseded(
          input.approvalId,
          "Remote state changed after card snapshot",
        );
      }
      const conflictRecord = upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        approvalId: input.approvalId ?? existingRow?.approvalId,
        entityUris: resolvedEntityUris,
        expectedPreimageHash: input.expectedPreimageHash,
        status: "conflict",
        result: {
          error: "数据已被其他操作修改，请刷新后重新确认",
          expectedPreimageHash: input.expectedPreimageHash,
          currentPreimageHash: preview.preimageHash,
          latestDiff: preview.diffs,
        },
      });
      recordOutcomeEffects({
        sessionId: input.sessionId,
        actionId: input.actionId,
        entityUris: resolvedEntityUris,
        summary: `${input.label ?? opId} rejected due to stale data conflict`,
        outcome: "conflict",
        newPreimageHash: preview.preimageHash,
        invalidateEntities: true,
        reason: "preimage_conflict",
      });
      return conflictRecord;
    }

    // Read-only operations execute directly without ChangeSet or approval gates.
    if (!def.hasWrites) {
      upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        entityUris: resolvedEntityUris,
        expectedPreimageHash: preview.preimageHash,
        status: "pending",
        result: null,
      });
      try {
        const res = await operations.execute(opId, input.params ?? {}, callCtx);
        if (res.outcome === "confirmed") {
          return upsertState({
            sessionId: input.sessionId,
            actionId: input.actionId,
            actionType: input.actionType,
            cardId: input.cardId,
            operationId: opId,
            requestHash,
            entityUris: resolvedEntityUris,
            expectedPreimageHash: preview.preimageHash,
            status: "applied",
            result: {
              outcome: "confirmed",
              data: res.data ?? null,
              details: res.details ?? null,
              preimageHash: preview.preimageHash,
            },
          });
        }
        return upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          operationId: opId,
          requestHash,
          entityUris: resolvedEntityUris,
          expectedPreimageHash: preview.preimageHash,
          status: res.outcome === "unknown" ? "unknown" : "rejected",
          result: { error: res.errorMessage ?? "Read operation failed", outcome: res.outcome },
        });
      } catch (err) {
        return upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          operationId: opId,
          requestHash,
          entityUris: resolvedEntityUris,
          expectedPreimageHash: preview.preimageHash,
          status: "failed",
          result: { error: toErrorMessage(err, String(err)) },
        });
      }
    }

    const requiresApproval = !isRiskAtMost(preview.effectiveRiskLevel, "draft_write");
    if (requiresApproval && !input.approvalId) {
      if (!options.approvals) {
        throw new AppError(
          "UNAUTHORIZED",
          `Operation "${opId}" requires persistent approval store`,
        );
      }
      const approval = options.approvals.create({
        kind: "operation",
        requesterActorId: input.actor.actorId,
        targetScope,
        sessionId: input.sessionId,
        entityUris: preview.targetUris,
        riskLevel: preview.effectiveRiskLevel,
        canonicalArgsHash: preview.canonicalArgsHash,
        preimageHash: preview.preimageHash,
        serverComputedDiff: preview.diffs,
        title: input.label ?? opId,
        message: def.description,
      });
      return upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        approvalId: approval.approvalId,
        entityUris: resolvedEntityUris,
        expectedPreimageHash: preview.preimageHash,
        status: "needs_approval",
        result: {
          approvalId: approval.approvalId,
          targetScope,
          riskLevel: approval.riskLevel,
          requiredRole: approval.requiredRole,
          canonicalArgsHash: approval.canonicalArgsHash,
          preimageHash: approval.preimageHash,
          serverComputedDiff: approval.serverComputedDiff,
          affectedRows: preview.affectedRows,
          expiresAt: approval.expiresAt,
          params: input.params ?? {},
        },
      });
    }

    let expectedHashForCas = input.expectedPreimageHash ?? preview.preimageHash;
    if (input.approvalId) {
      if (!options.approvals) {
        throw new AppError("UNAUTHORIZED", "Persistent approval store is unavailable");
      }
      const approval = options.approvals.get(input.approvalId);
      if (approval?.status !== "approved") {
        throw new AppError(
          "UNAUTHORIZED",
          "Valid approved record is required to execute this action",
        );
      }
      if (Date.parse(approval.expiresAt) <= Date.now()) {
        options.approvals.expireOverdue();
        throw new AppError("CONFLICT", "Approval has expired");
      }
      if (approval.targetScope !== targetScope) {
        throw new AppError("UNAUTHORIZED", "Approval scope does not match UI action scope");
      }
      if (!hasRole(input.actor, approval.requiredRole)) {
        throw new AppError(
          "UNAUTHORIZED",
          `Role "${approval.requiredRole}" is required to execute this action`,
        );
      }
      if (approval.canonicalArgsHash !== preview.canonicalArgsHash) {
        throw new AppError(
          "CONFLICT",
          "Action parameters changed after approval (canonicalArgsHash mismatch)",
        );
      }
      if (approval.preimageHash && preview.preimageHash !== approval.preimageHash) {
        options.approvals.markSuperseded(
          approval.approvalId,
          "Remote state changed after approval preview",
        );
        const conflictRecord = upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          operationId: opId,
          requestHash,
          approvalId: approval.approvalId,
          entityUris: resolvedEntityUris,
          expectedPreimageHash: approval.preimageHash,
          status: "conflict",
          result: {
            error: "审批后数据已发生变化，请刷新后重新发起确认",
            expectedPreimageHash: approval.preimageHash,
            currentPreimageHash: preview.preimageHash,
            latestDiff: preview.diffs,
          },
        });
        recordOutcomeEffects({
          sessionId: input.sessionId,
          actionId: input.actionId,
          entityUris: resolvedEntityUris,
          summary: `${input.label ?? opId} superseded because remote state changed after approval`,
          outcome: "conflict",
          newPreimageHash: preview.preimageHash,
          invalidateEntities: true,
          reason: "preimage_conflict",
        });
        return conflictRecord;
      }
      expectedHashForCas =
        input.expectedPreimageHash ?? approval.preimageHash ?? preview.preimageHash;
    }

    if (!options.changesets) {
      throw new AppError("INTERNAL", "ChangeSet engine is required for write UI actions");
    }

    const primaryUri =
      preview.targetUris[0] ?? toCanonicalUri(resolvedEntityUris[0] ?? input.actionId, def.system);

    const draft = options.changesets.createDraft({
      operationId: opId,
      requesterActorId: input.actor.actorId,
      targetScope,
      preimageHash: expectedHashForCas,
      steps: [
        {
          stepId: "apply",
          operationId: opId,
          targetUri: primaryUri,
          idempotencyKey: `${input.sessionId}:${input.actionId}`,
          args: input.params ?? {},
          expectedPreimageHash: expectedHashForCas,
          after: input.params ?? {},
        },
      ],
    });

    upsertState({
      sessionId: input.sessionId,
      actionId: input.actionId,
      actionType: input.actionType,
      cardId: input.cardId,
      operationId: opId,
      requestHash,
      changesetId: draft.changesetId,
      approvalId: input.approvalId ?? existingRow?.approvalId,
      entityUris: resolvedEntityUris,
      expectedPreimageHash: expectedHashForCas,
      status: "in_flight",
      result: { changesetId: draft.changesetId },
    });

    let capturedResult: StepExecutionResult | undefined;
    const executed = await options.changesets.execute({
      changesetId: draft.changesetId,
      actor: input.actor,
      approvalId: input.approvalId,
      readPreimage: async () =>
        (await operations.preview(opId, input.params ?? {}, callCtx)).preimageHash,
      runStep: async () => {
        const stepRes = await operations.execute(opId, input.params ?? {}, callCtx);
        capturedResult = stepRes;
        return stepRes;
      },
    });

    const step = executed.steps[0];
    if (!step) {
      throw new AppError("INTERNAL", "ChangeSet finished without step state");
    }

    if (step.outcome === "confirmed") {
      let newPreimageHash: string | undefined;
      if (typeof capturedResult?.details?.preimageHash === "string") {
        newPreimageHash = capturedResult.details.preimageHash;
      } else {
        try {
          newPreimageHash = (await operations.preview(opId, input.params ?? {}, callCtx))
            .preimageHash;
        } catch {
          // Do not downgrade an already confirmed write if post-preview fails.
        }
      }
      const record = upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        changesetId: draft.changesetId,
        approvalId: input.approvalId ?? existingRow?.approvalId,
        entityUris: resolvedEntityUris,
        expectedPreimageHash: expectedHashForCas,
        status: "applied",
        result: {
          outcome: "confirmed",
          changesetId: draft.changesetId,
          data: capturedResult?.data ?? null,
          details: capturedResult?.details ?? null,
          preimageHash: newPreimageHash ?? null,
        },
      });
      const receiptSummary =
        typeof capturedResult?.details?.summary === "string"
          ? capturedResult.details.summary
          : `${input.label ?? opId} applied via UI`;
      recordOutcomeEffects({
        sessionId: input.sessionId,
        actionId: input.actionId,
        entityUris: resolvedEntityUris,
        summary: receiptSummary,
        outcome: "applied",
        newPreimageHash,
        invalidateEntities: true,
        reason: `action_applied:${opId}`,
      });
      return record;
    }

    if (step.outcome === "rejected") {
      const isConflict = Boolean(step.errorMessage?.includes("Preimage hash mismatch"));
      const record = upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        operationId: opId,
        requestHash,
        changesetId: draft.changesetId,
        approvalId: input.approvalId ?? existingRow?.approvalId,
        entityUris: resolvedEntityUris,
        expectedPreimageHash: expectedHashForCas,
        status: isConflict ? "conflict" : "rejected",
        result: {
          outcome: "rejected",
          changesetId: draft.changesetId,
          error: step.errorMessage ?? "Operation rejected",
        },
      });
      recordOutcomeEffects({
        sessionId: input.sessionId,
        actionId: input.actionId,
        entityUris: resolvedEntityUris,
        summary: isConflict
          ? `${input.label ?? opId} rejected due to remote state drift`
          : `${input.label ?? opId} rejected: ${step.errorMessage ?? "denied"}`,
        outcome: isConflict ? "conflict" : "rejected",
        invalidateEntities: isConflict,
        reason: isConflict ? "preimage_conflict" : "action_rejected",
      });
      return record;
    }

    const record = upsertState({
      sessionId: input.sessionId,
      actionId: input.actionId,
      actionType: input.actionType,
      cardId: input.cardId,
      operationId: opId,
      requestHash,
      changesetId: draft.changesetId,
      approvalId: input.approvalId ?? existingRow?.approvalId,
      entityUris: resolvedEntityUris,
      expectedPreimageHash: expectedHashForCas,
      status: "unknown",
      result: {
        outcome: "unknown",
        changesetId: draft.changesetId,
        error: step.errorMessage ?? "Execution outcome is unknown; automatic retry is disabled",
        recoveryHint:
          step.recoveryHint ?? `请先对 ${resolvedEntityUris.join(", ") || opId} 执行只读核实`,
      },
    });
    recordOutcomeEffects({
      sessionId: input.sessionId,
      actionId: input.actionId,
      entityUris: resolvedEntityUris,
      summary: `${input.label ?? opId} outcome is unknown; read-only verification required before retrying`,
      outcome: "unknown",
      invalidateEntities: true,
      reason: "action_unknown",
    });
    return record;
  };

  return {
    register: (def, regOptions) => {
      legacyHandlers.set(def.actionType, def as UiActionHandlerDef);
      if (regOptions?.ownerId) {
        legacyOwners.set(def.actionType, regOptions.ownerId);
      } else {
        legacyOwners.delete(def.actionType);
      }
    },

    unregister: (actionType) => {
      legacyOwners.delete(actionType);
      return legacyHandlers.delete(actionType);
    },

    unregisterByOwner: (ownerId) => {
      let count = 0;
      for (const [actionType, owner] of legacyOwners.entries()) {
        if (owner === ownerId) {
          legacyOwners.delete(actionType);
          legacyHandlers.delete(actionType);
          count += 1;
        }
      }
      return count;
    },

    has: (actionType) =>
      Boolean(options.operations?.get(actionType)) || legacyHandlers.has(actionType),

    execute: async (input) => {
      const opId = input.operationId ?? input.actionType;
      if (options.operations?.get(opId)) {
        return executeOperation(input);
      }

      const def = legacyHandlers.get(input.actionType);
      if (!def) {
        throw new AppError("BAD_REQUEST", `UI action "${input.actionType}" is not allowlisted`);
      }
      const parsed = def.paramsSchema.safeParse(input.params ?? {});
      if (!parsed.success) {
        throw new AppError(
          "BAD_REQUEST",
          `Invalid params for ui_action "${input.actionType}": ${parsed.error.message}`,
        );
      }

      const entityUris = input.entityUris ?? [];
      const requestHash = computeCanonicalArgsHash({
        actionType: input.actionType,
        params: parsed.data,
        entityUris,
        expectedPreimageHash: input.expectedPreimageHash ?? null,
      });

      const existingRow = getRow(input.sessionId, input.actionId);
      if (existingRow) {
        if (existingRow.requestHash && existingRow.requestHash !== requestHash) {
          throw new AppError(
            "CONFLICT",
            `UI action "${input.actionId}" was already submitted with different parameters`,
          );
        }
        if (
          existingRow.status === "pending" ||
          existingRow.status === "in_flight" ||
          existingRow.status === "applied" ||
          existingRow.status === "unknown"
        ) {
          return rowToState(existingRow);
        }
      }

      upsertState({
        sessionId: input.sessionId,
        actionId: input.actionId,
        actionType: input.actionType,
        cardId: input.cardId,
        requestHash,
        entityUris,
        expectedPreimageHash: input.expectedPreimageHash ?? null,
        status: "in_flight",
        result: null,
      });
      try {
        const result = await def.execute({
          params: parsed.data,
          actor: input.actor,
          sessionId: input.sessionId,
          actionId: input.actionId,
        });
        const record = upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          requestHash,
          entityUris,
          expectedPreimageHash: input.expectedPreimageHash ?? null,
          status: "applied",
          result,
        });
        recordOutcomeEffects({
          sessionId: input.sessionId,
          actionId: input.actionId,
          entityUris,
          summary: `${input.label ?? input.actionType} applied via UI`,
          outcome: "applied",
          invalidateEntities: true,
          reason: `action_applied:${input.actionType}`,
        });
        return record;
      } catch (err) {
        return upsertState({
          sessionId: input.sessionId,
          actionId: input.actionId,
          actionType: input.actionType,
          cardId: input.cardId,
          requestHash,
          entityUris,
          expectedPreimageHash: input.expectedPreimageHash ?? null,
          status: "failed",
          result: { error: toErrorMessage(err, String(err)) },
        });
      }
    },

    verifyUnknown: async ({ sessionId, actionId, targetScope, actor }) => {
      if (!hasRole(actor, "operator")) {
        throw new AppError("UNAUTHORIZED", 'Role "operator" is required to verify unknown actions');
      }
      const existingRow = getRow(sessionId, actionId);
      if (!existingRow) {
        throw new AppError("NOT_FOUND", `UI action not found: ${actionId}`);
      }
      if (existingRow.status !== "unknown") {
        throw new AppError(
          "CONFLICT",
          `UI action "${actionId}" is "${existingRow.status}", not "unknown"`,
        );
      }
      const opId = existingRow.operationId ?? existingRow.actionType;
      const def = options.operations?.get(opId);
      if (!def?.verify) {
        throw new AppError(
          "BAD_REQUEST",
          `Operation "${opId}" does not support read-only verification`,
        );
      }
      const entityUris = parseEntityUris(existingRow.entityUrisJson);
      const targetUri = toCanonicalUri(entityUris[0] ?? actionId, def.system);
      const outcome = await def.verify(targetUri, {
        principal: actor,
        scope: normalizeScope(targetScope, def.system),
      });
      if (outcome === "unknown") {
        return rowToState(existingRow);
      }
      if (existingRow.changesetId && options.changesets) {
        const cs = options.changesets.get(existingRow.changesetId);
        const unknownStepId = cs?.steps.find((s) => s.outcome === "unknown")?.stepId ?? "apply";
        options.changesets.settleUnknownStep({
          changesetId: existingRow.changesetId,
          stepId: unknownStepId,
          resolution: outcome,
          actorId: actor.actorId,
          note: `Settled via read-only verify (${outcome})`,
        });
      }
      const nextStatus: UiActionStatus = outcome === "confirmed" ? "applied" : "rejected";
      const record = upsertState({
        sessionId,
        actionId,
        actionType: existingRow.actionType,
        cardId: existingRow.cardId,
        operationId: existingRow.operationId,
        requestHash: existingRow.requestHash,
        changesetId: existingRow.changesetId,
        approvalId: existingRow.approvalId,
        entityUris,
        expectedPreimageHash: existingRow.expectedPreimageHash,
        status: nextStatus,
        result: {
          outcome,
          verified: true,
          changesetId: existingRow.changesetId,
        },
      });
      recordOutcomeEffects({
        sessionId,
        actionId,
        entityUris,
        summary: `${opId} verified as ${outcome}`,
        outcome: outcome === "confirmed" ? "applied" : "rejected",
        invalidateEntities: outcome === "confirmed",
        reason: `action_verified:${outcome}`,
      });
      return record;
    },

    markApprovalDenied: (approvalId, reason) => {
      const rows = domainDb.orm
        .select()
        .from(uiActionStates)
        .where(
          and(
            eq(uiActionStates.approvalId, approvalId),
            eq(uiActionStates.status, "needs_approval"),
          ),
        )
        .all();
      for (const row of rows) {
        upsertState({
          sessionId: row.sessionId,
          actionId: row.actionId,
          actionType: row.actionType,
          cardId: row.cardId,
          operationId: row.operationId,
          requestHash: row.requestHash,
          changesetId: row.changesetId,
          approvalId: row.approvalId,
          entityUris: parseEntityUris(row.entityUrisJson),
          expectedPreimageHash: row.expectedPreimageHash,
          status: "rejected",
          result: { outcome: "rejected", error: reason || "Approval denied" },
        });
      }
      return rows.length;
    },

    listStates: (sessionId) => {
      const rows = domainDb.orm
        .select()
        .from(uiActionStates)
        .where(eq(uiActionStates.sessionId, sessionId))
        .orderBy(desc(uiActionStates.updatedAt))
        .all();
      return rows.map(rowToState);
    },

    recoverOnStartup: () => {
      const updatedAt = nowIso();
      const rows = domainDb.orm
        .select()
        .from(uiActionStates)
        .where(eq(uiActionStates.status, "in_flight"))
        .all();
      for (const row of rows) {
        domainDb.orm
          .update(uiActionStates)
          .set({
            status: "unknown",
            resultJson: JSON.stringify({
              outcome: "unknown",
              error: "Interrupted during server restart; read-only verification required",
            }),
            updatedAt,
          })
          .where(
            and(
              eq(uiActionStates.sessionId, row.sessionId),
              eq(uiActionStates.actionId, row.actionId),
              eq(uiActionStates.status, "in_flight"),
            ),
          )
          .run();
      }
      return rows.length;
    },
  };
}
