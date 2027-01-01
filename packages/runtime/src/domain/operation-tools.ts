import type { CanonicalUri, StepOutcome } from "../types/primitives.js";
import {
  matchesApprovedPreview,
  type PersistentApprovalStore,
  type StandingGrantStore,
} from "./approvals.js";
import type { Principal } from "./auth.js";
import { sanitizeInline } from "./canonical.js";
import { type ChangeSetEngine, singleWriteDraft } from "./changesets.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import { operationPolicy } from "./operation-policy.js";
import {
  type OperationRegistry,
  type StepExecutionResult,
  sameWritePreview,
} from "./operations.js";
import type { HeadlessUiBridge } from "./pi-ui-bridge.js";

export interface OperationToolInvocationResult {
  summaryText: string;
  outcome: StepOutcome;
  dataRef?: string;
  hasMore?: boolean;
  recoveryHint?: string;
  approvalId?: string;
  deferredToApproval?: boolean;
  details?: Record<string, unknown>;
}

/**
 * Shared execution adapter that mounts any registered `Operation` as a safe tool
 * call (for Pi Agent) OR as an unattended scheduler run:
 * - Always recomputes preview, diff, canonicalArgsHash, and effectiveRiskLevel server-side.
 * - For scheduler runs lacking a qualifying StandingGrant, creates a persistent approval
 *   and returns `deferredToApproval: true` immediately so the worker slot is freed!
 * - Routes write operations through `ChangeSetEngine` so `in_flight` state
 *   is persisted before dispatch, approvals are superseded on completion/drift, and crashes
 *   recover cleanly as `unknown` without blind replay.
 * - Persists large structured `details.data` into DataSnapshotStore (`dataRef`) and sanitizes
 *   untrusted text before sending summaries back to the LLM.
 */
interface Invocation {
  idempotencyKey?: string;
  operations: OperationRegistry;
  approvals: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  dataSnapshots?: DataSnapshotStore;
  uiBridge?: HeadlessUiBridge;
  operationId: string;
  rawInput: unknown;
  principal: Principal;
  scope: string;
  sessionId?: string;
  jobRunId?: string;
  signal?: AbortSignal;
}

export async function executeGuardedOperation(
  options: Invocation,
): Promise<StepExecutionResult | OperationToolInvocationResult> {
  const prepared = options.operations.prepare(options.operationId, options.rawInput, {
    principal: options.principal,
    scope: options.scope,
    signal: options.signal,
  });

  const preview = await prepared.preview();
  if (operationPolicy(preview.effectiveRiskLevel).isReadOnly) return prepared.execute();
  let approvalId: string | undefined;

  function hasLiveGrant() {
    const { principal, grants } = options;
    if (principal.kind !== "scheduler" || !principal.grantId || !grants) return false;
    return grants.evaluate({
      grantId: principal.grantId,
      operationId: options.operationId,
      scope: options.scope,
      riskLevel: preview.effectiveRiskLevel,
      affectedRows: preview.affectedRows,
    }).allowed;
  }
  if (options.principal.kind === "scheduler" && !hasLiveGrant()) {
    const approval = options.approvals.create({
      kind: "operation",
      requesterActorId: options.principal.actorId,
      ownerActorId: options.principal.ownerActorId,
      targetScope: options.scope,
      jobRunId: options.jobRunId,
      entityUris: preview.targetUris,
      riskLevel: preview.effectiveRiskLevel,
      canonicalArgsHash: preview.canonicalArgsHash,
      preimageHash: preview.preimageHash,
      serverComputedDiff: preview.diffs,
      title: `Scheduled operation "${options.operationId}" awaiting approval`,
      message: `Scope=${options.scope}, risk=${preview.effectiveRiskLevel}, affectedRows=${preview.affectedRows}`,
    });
    return {
      summaryText: sanitizeInline(
        `Operation "${options.operationId}" paused and queued for approval (${approval.approvalId}).`,
      ),
      outcome: "rejected",
      approvalId: approval.approvalId,
      deferredToApproval: true,
    };
  }
  if (!options.changesets)
    return { summaryText: "Write blocked: ChangeSet engine unavailable.", outcome: "rejected" };
  if (options.principal.kind !== "scheduler") {
    if (!options.uiBridge?.confirmWithId) {
      return {
        summaryText: `Operation "${options.operationId}" blocked: persistent execution or approval bridge unavailable.`,
        outcome: "rejected",
      };
    }

    const confirmRequest = {
      title: `Execute ${options.operationId}`,
      message: `Scope=${options.scope}, risk=${preview.effectiveRiskLevel}, affectedRows=${preview.affectedRows}`,
      targetScope: options.scope,
      sessionId: options.sessionId,
      requesterActorId: options.principal.actorId,
      riskLevel: preview.effectiveRiskLevel,
      entityUris: preview.targetUris,
      canonicalArgsHash: preview.canonicalArgsHash,
      preimageHash: preview.preimageHash,
      serverComputedDiff: preview.diffs,
      signal: options.signal,
    };
    const decision = await options.uiBridge.confirmWithId(confirmRequest);
    approvalId = decision.approvalId;
    if (!decision.approved || !approvalId) {
      return {
        summaryText: sanitizeInline(`Operation "${options.operationId}" denied or timed out.`),
        outcome: "rejected",
        ...(approvalId ? { approvalId } : {}),
      };
    }

    const approved = options.approvals.get(approvalId);
    if (
      !approved ||
      !matchesApprovedPreview(approved, preview, {
        kind: "tool_call",
        sessionId: options.sessionId,
        requesterActorId: options.principal.actorId,
        affectedRows: preview.affectedRows,
      })
    ) {
      return { summaryText: "Approval does not match the requested write.", outcome: "rejected" };
    }
  }

  const primaryUri = (preview.targetUris[0] ??
    `coco:${options.scope}:op/${options.operationId}`) as CanonicalUri;
  const draft = options.changesets.createDraft(
    singleWriteDraft({
      operationId: options.operationId,
      actor: options.principal,
      targetScope: options.scope,
      targetUri: primaryUri,
      idempotencyKey: options.idempotencyKey,
      preimageHash: preview.preimageHash,
      args: prepared.args,
    }),
  );
  let capturedResult: StepExecutionResult | undefined;
  const executed = await options.changesets.execute({
    changesetId: draft.changesetId,
    actor: options.principal,
    approvalId,
    readPreimage: async () =>
      sameWritePreview(preview, await prepared.preview()) ? preview.preimageHash : null,
    runStep: async () => {
      if (options.signal?.aborted || (options.principal.kind === "scheduler" && !hasLiveGrant()))
        return { outcome: "rejected", errorMessage: "Authorization no longer current" };
      capturedResult = await prepared.execute();
      return capturedResult;
    },
  });
  const step = executed.steps[0];
  if (capturedResult) return capturedResult;
  if (step?.outcome === "rejected")
    return {
      outcome: "rejected",
      errorMessage: executed.preimageConflicts.includes(step.stepId)
        ? "Target state drifted after preview."
        : (step.errorMessage ?? "Operation rejected"),
    };
  return {
    outcome: "unknown",
    errorMessage: step?.errorMessage ?? "Execution outcome is unknown",
    recoveryHint: step?.recoveryHint ?? undefined,
  };
}

export async function invokeGuardedOperation(
  options: Invocation,
): Promise<OperationToolInvocationResult> {
  const execRes = await executeGuardedOperation(options);
  if ("summaryText" in execRes) return execRes;
  let dataRef: string | undefined;
  let hasMore = false;
  let previewSnippet = "";
  const structuredData = execRes.details?.data ?? execRes.data;
  if (structuredData !== undefined && options.dataSnapshots) {
    try {
      const snap = options.dataSnapshots.put({
        sessionId: options.sessionId,
        data: structuredData,
      });
      dataRef = snap.dataRef;
      hasMore = snap.hasMore;
      previewSnippet = sanitizeInline(JSON.stringify(snap.preview), 400);
    } catch {
      // Presentation storage must never turn a settled write into a retryable error.
      previewSnippet = "Snapshot unavailable.";
    }
  }

  const summaryBase =
    execRes.outcome === "confirmed"
      ? `Operation "${options.operationId}" confirmed.`
      : execRes.outcome === "unknown"
        ? `Operation "${options.operationId}" outcome unknown; verify read-only before retrying.`
        : `Operation "${options.operationId}" rejected: ${execRes.errorMessage ?? "unknown error"}`;

  return {
    summaryText: sanitizeInline(
      [summaryBase, dataRef ? `dataRef=${dataRef}` : "", previewSnippet].filter(Boolean).join(" "),
      800,
    ),
    outcome: execRes.outcome,
    dataRef,
    hasMore,
    recoveryHint: execRes.recoveryHint,
    ...(execRes.details ? { details: execRes.details } : {}),
  };
}
