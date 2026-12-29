import type { StepOutcome } from "../types/primitives.js";
import type { PersistentApprovalStore, StandingGrantStore } from "./approvals.js";
import type { Principal } from "./auth.js";
import { sanitizeInline } from "./canonical.js";
import type { DataSnapshotStore } from "./data-snapshots.js";
import type { OperationRegistry } from "./operations.js";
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
 * - Persists large structured `details.data` into DataSnapshotStore (`dataRef`) and sanitizes
 *   untrusted text before sending summaries back to the LLM.
 */
export async function invokeGuardedOperation(options: {
  operations: OperationRegistry;
  approvals: PersistentApprovalStore;
  grants?: StandingGrantStore;
  dataSnapshots?: DataSnapshotStore;
  uiBridge?: HeadlessUiBridge;
  operationId: string;
  rawInput: unknown;
  principal: Principal;
  scope: string;
  sessionId?: string;
  jobRunId?: string;
  signal?: AbortSignal;
}): Promise<OperationToolInvocationResult> {
  const preview = await options.operations.preview(options.operationId, options.rawInput, {
    principal: options.principal,
    scope: options.scope,
    signal: options.signal,
  });

  if (preview.effectiveRiskLevel !== "read") {
    let authorized = false;

    if (options.principal.kind === "scheduler" && options.principal.grantId && options.grants) {
      const verdict = options.grants.evaluate({
        grantId: options.principal.grantId,
        operationId: options.operationId,
        scope: options.scope,
        riskLevel: preview.effectiveRiskLevel,
        affectedRows: preview.affectedRows,
      });
      authorized = verdict.allowed;
    }

    if (!authorized) {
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

      const approved = await options.uiBridge.confirm({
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
      });
      if (!approved) {
        return {
          summaryText: sanitizeInline(`Operation "${options.operationId}" denied or timed out.`),
          outcome: "rejected",
        };
      }

      // CAS preimage check right before execution to guard against TOCTOU drift!
      const freshPreview = await options.operations.preview(options.operationId, options.rawInput, {
        principal: options.principal,
        scope: options.scope,
        signal: options.signal,
      });
      if (freshPreview.preimageHash !== preview.preimageHash) {
        return {
          summaryText: sanitizeInline(
            `Operation "${options.operationId}" aborted: target state drifted after approval.`,
          ),
          outcome: "rejected",
        };
      }
    }
  }

  const execRes = await options.operations.execute(options.operationId, options.rawInput, {
    principal: options.principal,
    scope: options.scope,
    signal: options.signal,
  });

  let dataRef: string | undefined;
  let hasMore = false;
  let previewSnippet = "";
  const structuredData = execRes.details?.data ?? execRes.data;
  if (structuredData !== undefined && options.dataSnapshots) {
    const snap = options.dataSnapshots.put({
      sessionId: options.sessionId,
      data: structuredData,
    });
    dataRef = snap.dataRef;
    hasMore = snap.hasMore;
    previewSnippet = sanitizeInline(JSON.stringify(snap.preview), 400);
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
