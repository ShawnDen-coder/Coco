import { AppError, toErrorMessage } from "../errors.js";
import type { UiActionStatus } from "../types/primitives.js";
import { hasRole } from "./auth.js";
import { computeCanonicalArgsHash } from "./canonical.js";
import type { DomainDb } from "./storage/db.js";
import { executeUiOperation, normalizeScope, toCanonicalUri } from "./ui-action-execution.js";
import { createUiActionStateStore, parseEntityUris, rowToState } from "./ui-action-state.js";
import type {
  UiActionHandlerDef,
  UiActionRegistry,
  UiActionRegistryOptions,
} from "./ui-action-types.js";

export type * from "./ui-action-types.js";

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

  const store = createUiActionStateStore(domainDb, options);
  const { getRow, upsertState, recordOutcomeEffects, maintenance } = store;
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
        return executeUiOperation(input, options, store);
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

    ...maintenance,
  };
}
