import { AppError, toErrorMessage } from "../errors.js";
import type { CanonicalUri } from "../types/primitives.js";
import { assertApprovalUsable, matchesApprovedPreview } from "./approvals.js";
import { computeCanonicalArgsHash } from "./canonical.js";
import { singleWriteDraft } from "./changesets.js";
import { operationPolicy } from "./operation-policy.js";
import {
  type PreparedOperation,
  type StepExecutionResult,
  sameWritePreview,
} from "./operations.js";
import { rowToState, shouldReuseAction, type UiActionStateStore } from "./ui-action-state.js";
import type {
  ExecuteUiActionInput,
  UiActionRegistryOptions,
  UiActionStateRecord,
} from "./ui-action-types.js";

export function normalizeScope(scope?: string, system?: string): string {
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

export function toCanonicalUri(value: string, fallbackSystem: string): CanonicalUri {
  if (isCanonicalUri(value)) return value;
  return `coco:${fallbackSystem}:entity/${value}`;
}

function requestFingerprint(input: ExecuteUiActionInput) {
  return computeCanonicalArgsHash({
    actionType: input.actionType,
    operationId: input.operationId ?? input.actionType,
    params: input.params ?? {},
    entityUris: input.entityUris ?? [],
    expectedPreimageHash: input.expectedPreimageHash ?? null,
  });
}

// Older clients send the enriched preview fields on approval. Restore the original
// request only if both the persisted action and the submitted preview match.
function restoreRequest(
  input: ExecuteUiActionInput,
  prior: UiActionStateRecord,
): ExecuteUiActionInput {
  if (
    !input.approvalId ||
    input.approvalId !== prior.approvalId ||
    prior.status !== "needs_approval"
  )
    return input;
  const saved = prior.result as {
    request?: { entityUris: string[]; expectedPreimageHash?: string };
  };
  if (
    !saved?.request ||
    input.expectedPreimageHash !== prior.expectedPreimageHash ||
    JSON.stringify(input.entityUris) !== JSON.stringify(prior.entityUris)
  )
    return input;
  return {
    ...input,
    entityUris: saved.request.entityUris,
    expectedPreimageHash: saved.request.expectedPreimageHash,
  };
}

async function readOperationResult(prepared: PreparedOperation, preimageHash: string) {
  try {
    const res = await prepared.execute();
    if (res.outcome === "confirmed")
      return {
        status: "applied" as const,
        result: {
          outcome: res.outcome,
          data: res.data ?? null,
          details: res.details ?? null,
          preimageHash,
        },
      };
    return {
      status: res.outcome === "unknown" ? ("unknown" as const) : ("rejected" as const),
      result: { error: res.errorMessage ?? "Read operation failed", outcome: res.outcome },
    };
  } catch (err) {
    return { status: "failed" as const, result: { error: toErrorMessage(err) } };
  }
}

export async function executeUiOperation(
  submission: ExecuteUiActionInput,
  options: UiActionRegistryOptions,
  store: Pick<UiActionStateStore, "getRow" | "upsertState" | "recordOutcomeEffects">,
  bound?: { prepared: PreparedOperation; invalidationUri: string; assertCurrent(): void },
): Promise<UiActionStateRecord> {
  const { getRow, upsertState, recordOutcomeEffects } = store;
  const operations = options.operations;
  const opId = submission.operationId ?? submission.actionType;
  const def = operations?.get(opId);
  if (!operations || !def)
    throw new AppError("BAD_REQUEST", `UI action "${opId}" is not allowlisted`);
  const row = getRow(submission.sessionId, submission.actionId);
  const prior = row && rowToState(row);
  const input = prior ? restoreRequest(submission, prior) : submission;
  const { sessionId, actionId, actionType, cardId, approvalId } = input;
  const requestHash = requestFingerprint(input);
  const targetScope = normalizeScope(input.targetScope, def.system);
  if (prior && shouldReuseAction(row, requestHash)) return prior;
  if (approvalId && (prior?.status !== "needs_approval" || prior.approvalId !== approvalId)) {
    throw new AppError("CONFLICT", "Approval does not match pending UI action");
  }
  if (prior?.status === "needs_approval" && !approvalId) {
    const record = prior.approvalId && options.approvals?.get(prior.approvalId);
    if (
      record &&
      (record.status === "pending" || record.status === "approved") &&
      Date.parse(record.expiresAt) > Date.now()
    )
      return prior;
  }
  const prepared =
    bound?.prepared ??
    operations.prepare(opId, input.params ?? {}, {
      principal: input.actor,
      scope: targetScope,
    });
  const base = {
    sessionId,
    actionId,
    actionType,
    cardId,
    operationId: opId,
    requestHash,
    approvalId,
    entityUris: input.entityUris ?? [],
    expectedPreimageHash: input.expectedPreimageHash,
  };
  // SQLite is synchronous and the instance lock excludes other writers. Reserve
  // before the first await, without holding a transaction over plugin code.
  upsertState({ ...base, status: "pending", result: null });
  try {
    const preview = await prepared.preview();
    bound?.assertCurrent();
    const policy = operationPolicy(preview.effectiveRiskLevel);
    const resolvedEntityUris = [...new Set([...base.entityUris, ...preview.targetUris])];
    // Keep external identifiers in the governed record, not the model receipt or view notification.
    const effect = {
      sessionId,
      actionId,
      entityUris: bound ? [bound.invalidationUri] : resolvedEntityUris,
    };
    const previewed = {
      ...base,
      entityUris: resolvedEntityUris,
      expectedPreimageHash: preview.preimageHash,
    };
    const approvals = options.approvals;
    if ((policy.needsApproval || approvalId) && !approvals)
      throw new AppError("UNAUTHORIZED", "Persistent approval store is unavailable");
    const approved =
      approvalId && approvals
        ? assertApprovalUsable(approvals, approvalId, {
            targetScope,
            actor: input.actor,
            canonicalArgsHash: preview.canonicalArgsHash,
          })
        : undefined;
    const expectedHashForCas =
      input.expectedPreimageHash ?? approved?.preimageHash ?? preview.preimageHash;
    const impact = prior?.result;
    const changedApproval =
      approved &&
      !matchesApprovedPreview(approved, preview, {
        kind: "operation",
        sessionId,
        requesterActorId: input.actor.actorId,
        affectedRows:
          impact && typeof impact === "object" && "affectedRows" in impact
            ? impact.affectedRows
            : undefined,
      });
    if (changedApproval || (!policy.isReadOnly && expectedHashForCas !== preview.preimageHash)) {
      if (approvalId) approvals?.markSuperseded(approvalId, "Remote state changed after preview");
      const conflict = upsertState({
        ...previewed,
        expectedPreimageHash: expectedHashForCas,
        status: "conflict",
        result: {
          error: "数据已被其他操作修改，请刷新后重新确认",
          expectedPreimageHash: expectedHashForCas,
          currentPreimageHash: preview.preimageHash,
          latestDiff: preview.diffs,
        },
      });
      recordOutcomeEffects({
        ...effect,
        summary: `${input.label ?? opId} rejected due to stale data conflict`,
        outcome: "conflict",
        newPreimageHash: preview.preimageHash,
        invalidateEntities: true,
        reason: "preimage_conflict",
      });
      return conflict;
    }
    if (policy.isReadOnly) {
      const result = await readOperationResult(prepared, preview.preimageHash);
      return upsertState({ ...previewed, ...result });
    }
    if (policy.needsApproval && !approvalId && approvals) {
      const approval = approvals.create({
        kind: "operation",
        requesterActorId: input.actor.actorId,
        targetScope,
        sessionId,
        entityUris: preview.targetUris,
        riskLevel: preview.effectiveRiskLevel,
        canonicalArgsHash: preview.canonicalArgsHash,
        preimageHash: preview.preimageHash,
        serverComputedDiff: preview.diffs,
        title: input.label ?? opId,
        message: def.description,
      });
      return upsertState({
        ...previewed,
        approvalId: approval.approvalId,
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
          request: {
            entityUris: base.entityUris,
            expectedPreimageHash: input.expectedPreimageHash,
          },
        },
      });
    }
    if (!options.changesets)
      throw new AppError("INTERNAL", "ChangeSet engine is required for write UI actions");
    const primaryUri =
      preview.targetUris[0] ?? toCanonicalUri(resolvedEntityUris[0] ?? actionId, def.system);
    const draft = options.changesets.createDraft(
      singleWriteDraft({
        operationId: opId,
        actor: input.actor,
        targetScope,
        targetUri: primaryUri,
        preimageHash: expectedHashForCas,
        idempotencyKey: `${sessionId}:${actionId}`,
        args: prepared.args,
      }),
    );
    const executing = { ...previewed, changesetId: draft.changesetId };
    let capturedResult: StepExecutionResult | undefined;
    const executed = await options.changesets.execute({
      changesetId: draft.changesetId,
      actor: input.actor,
      approvalId,
      readPreimage: async () =>
        sameWritePreview(preview, await prepared.preview()) ? preview.preimageHash : null,
      runStep: async () => {
        if (bound) {
          try {
            bound.assertCurrent();
            if (approvalId && approvals)
              assertApprovalUsable(approvals, approvalId, {
                targetScope,
                actor: input.actor,
                canonicalArgsHash: preview.canonicalArgsHash,
              });
          } catch {
            if (approvalId) approvals?.markSuperseded(approvalId, "Resource confirmation expired");
            return {
              outcome: "rejected",
              errorMessage: "Resource confirmation is no longer current",
            };
          }
        }
        upsertState({
          ...executing,
          status: "in_flight",
          result: { changesetId: draft.changesetId },
        });
        capturedResult = await prepared.execute();
        return capturedResult;
      },
    });
    const step = executed.steps[0];
    if (!step) throw new AppError("INTERNAL", "ChangeSet finished without step state");
    if (step.outcome === "confirmed") {
      let newPreimageHash: string | undefined;
      if (typeof capturedResult?.details?.preimageHash === "string") {
        newPreimageHash = capturedResult.details.preimageHash;
      } else if (!bound) {
        try {
          newPreimageHash = (await prepared.preview()).preimageHash;
        } catch {
          // Do not downgrade an already confirmed write if post-preview fails.
        }
      }
      const record = upsertState({
        ...executing,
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
        ...effect,
        summary: receiptSummary,
        outcome: "applied",
        newPreimageHash,
        invalidateEntities: true,
        reason: `action_applied:${opId}`,
      });
      return record;
    }

    if (step.outcome === "rejected") {
      const isConflict = executed.preimageConflicts.includes(step.stepId);
      const record = upsertState({
        ...executing,
        status: isConflict ? "conflict" : "rejected",
        result: {
          outcome: "rejected",
          changesetId: draft.changesetId,
          error: step.errorMessage ?? "Operation rejected",
        },
      });
      recordOutcomeEffects({
        ...effect,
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
      ...executing,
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
      ...effect,
      summary: `${input.label ?? opId} outcome is unknown; read-only verification required before retrying`,
      outcome: "unknown",
      invalidateEntities: true,
      reason: "action_unknown",
    });
    return record;
  } catch (err) {
    const current = getRow(sessionId, actionId);
    if (current?.status === "pending") {
      if (bound) {
        if (approvalId) options.approvals?.markSuperseded(approvalId, "Resource binding changed");
        return upsertState({
          ...base,
          status: "conflict",
          result: { error: "Resource changed; preview again" },
        });
      }
      if (approvalId && prior) upsertState({ ...prior, requestHash });
      else upsertState({ ...base, status: "failed", result: { error: toErrorMessage(err) } });
    }
    throw err;
  }
}
