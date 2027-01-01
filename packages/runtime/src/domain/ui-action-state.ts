import { and, desc, eq, inArray } from "drizzle-orm";
import { AppError } from "../errors.js";
import type { UiActionStatus } from "../types/primitives.js";
import { nowIso, parseJsonOrNull } from "../utils.js";
import type { DomainDb } from "./storage/db.js";
import { uiActionStates } from "./storage/schema/index.js";
import type {
  UiActionRegistry,
  UiActionRegistryOptions,
  UiActionStateRecord,
} from "./ui-action-types.js";

type UiActionStateRow = typeof uiActionStates.$inferSelect;

export function shouldReuseAction(row: UiActionStateRow | undefined, requestHash: string): boolean {
  if (!row) return false;
  if (row.requestHash && row.requestHash !== requestHash)
    throw new AppError(
      "CONFLICT",
      `UI action "${row.actionId}" was already submitted with different parameters`,
    );
  return ["pending", "in_flight", "applied", "unknown"].includes(row.status);
}

function parseEntityUris(raw: string | null): string[] {
  const parsed = parseJsonOrNull<unknown>(raw);
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
}

export function rowToState(row: UiActionStateRow): UiActionStateRecord {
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

export function createUiActionStateStore(domainDb: DomainDb, options: UiActionRegistryOptions) {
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

    const values = {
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
    };
    domainDb.orm
      .insert(uiActionStates)
      .values(values)
      .onConflictDoUpdate({
        target: [uiActionStates.sessionId, uiActionStates.actionId],
        set: values,
      })
      .run();

    const record = rowToState(values);
    options.onStateChanged?.(record);
    return record;
  };

  const updateOutcome = (row: UiActionStateRow, status: UiActionStatus, result: unknown) =>
    upsertState({ ...rowToState(row), requestHash: row.requestHash, status, result });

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

  const maintenance: Pick<
    UiActionRegistry,
    "listStates" | "markApprovalDenied" | "recoverOnStartup"
  > = {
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
        updateOutcome(row, "rejected", { outcome: "rejected", error: reason || "Approval denied" });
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
      const rows = domainDb.orm
        .select()
        .from(uiActionStates)
        .where(inArray(uiActionStates.status, ["pending", "in_flight", "needs_approval"]))
        .all();
      let recovered = 0;
      for (const row of rows) {
        const approval = row.approvalId ? options.approvals?.get(row.approvalId) : undefined;
        if (row.status === "needs_approval") {
          if (row.actionType.startsWith("resource:")) {
            if (row.approvalId)
              options.approvals?.markSuperseded(row.approvalId, "Resource workspace expired");
            updateOutcome(row, "rejected", { error: "Resource workspace expired" });
            recovered++;
            continue;
          }
          if (
            approval &&
            (approval.status === "pending" || approval.status === "approved") &&
            Date.parse(approval.expiresAt) > Date.now()
          )
            continue;
          updateOutcome(row, "rejected", { error: "Approval no longer valid" });
        } else if (row.status === "pending") {
          updateOutcome(row, "failed", { error: "Interrupted before dispatch; safe to retry" });
        } else {
          const step = row.changesetId
            ? options.changesets?.get(row.changesetId)?.steps[0]
            : undefined;
          const status =
            step?.outcome === "confirmed"
              ? "applied"
              : step?.outcome === "rejected"
                ? "rejected"
                : "unknown";
          updateOutcome(
            row,
            status,
            status === "unknown"
              ? {
                  outcome: "unknown",
                  error: "Interrupted during runtime restart; read-only verification required",
                }
              : { outcome: step?.outcome, recovered: true },
          );
        }
        recovered++;
      }
      return recovered;
    },
  };
  // The caller must reserve synchronously before starting asynchronous preflight.
  const occupiedTarget = (lock: string) =>
    domainDb.orm
      .select()
      .from(uiActionStates)
      .where(
        and(
          eq(uiActionStates.actionType, lock),
          inArray(uiActionStates.status, ["pending", "needs_approval", "in_flight", "unknown"]),
        ),
      )
      .get();
  return { getRow, occupiedTarget, upsertState, updateOutcome, recordOutcomeEffects, maintenance };
}
export type UiActionStateStore = ReturnType<typeof createUiActionStateStore>;
