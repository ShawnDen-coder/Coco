import { toErrorMessage } from "../errors.js";
import type { CanonicalUri, StepOutcome } from "../types/primitives.js";
import type { PersistentApprovalStore, StandingGrantStore } from "./approvals.js";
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
 * - Routes write operations through `ChangeSetEngine` (when supplied) so `in_flight` state
 *   is persisted before dispatch, approvals are superseded on completion/drift, and crashes
 *   recover cleanly as `unknown` without blind replay.
 * - Persists large structured `details.data` into DataSnapshotStore (`dataRef`) and sanitizes
 *   untrusted text before sending summaries back to the LLM.
 */
interface Invocation {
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
  const isReadOnly = operationPolicy(preview.effectiveRiskLevel).isReadOnly;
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
  if (!isReadOnly) {
    if (!hasLiveGrant()) {
      if (options.principal.kind === "scheduler") {
        // Never block scheduler worker slots waiting on humans!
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

      if (!options.uiBridge) {
        return {
          summaryText: `Operation "${options.operationId}" blocked: approval bridge unavailable.`,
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
      const decision = options.uiBridge.confirmWithId
        ? await options.uiBridge.confirmWithId(confirmRequest)
        : { approved: await options.uiBridge.confirm(confirmRequest), approvalId: undefined };
      approvalId = decision.approvalId;
      if (!decision.approved) {
        return {
          summaryText: sanitizeInline(`Operation "${options.operationId}" denied or timed out.`),
          outcome: "rejected",
          ...(approvalId ? { approvalId } : {}),
        };
      }

      // CAS preimage check right before execution to guard against TOCTOU drift!
      const freshPreview = await prepared.preview();
      if (!sameWritePreview(preview, freshPreview)) {
        if (approvalId) {
          options.approvals.markSuperseded(approvalId, "Target state drifted after approval");
        }
        return {
          summaryText: sanitizeInline(
            `Operation "${options.operationId}" aborted: target state drifted after approval.`,
          ),
          outcome: "rejected",
          ...(approvalId ? { approvalId } : {}),
        };
      }
    }
  }

  let execRes: StepExecutionResult;
  if (!isReadOnly && options.changesets) {
    const primaryUri = (preview.targetUris[0] ??
      `coco:${options.scope}:op/${options.operationId}`) as CanonicalUri;
    const draft = options.changesets.createDraft(
      singleWriteDraft({
        operationId: options.operationId,
        actor: options.principal,
        targetScope: options.scope,
        targetUri: primaryUri,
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
    if (capturedResult) {
      execRes = capturedResult;
    } else if (step?.outcome === "rejected") {
      execRes = {
        outcome: "rejected",
        errorMessage: step.errorMessage ?? "Operation rejected",
      };
    } else {
      execRes = {
        outcome: "unknown",
        errorMessage: step?.errorMessage ?? "Execution outcome is unknown",
        recoveryHint: step?.recoveryHint ?? undefined,
      };
    }
  } else {
    try {
      execRes = await prepared.execute();
    } catch (err) {
      if (!isReadOnly) {
        execRes = {
          outcome: "unknown",
          errorMessage: toErrorMessage(err),
          recoveryHint: `Verify remote state of "${options.operationId}" read-only before retrying`,
        };
      } else {
        throw err;
      }
    }
  }

  return execRes;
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
