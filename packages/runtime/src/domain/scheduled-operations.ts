import type { PersistentApprovalStore, StandingGrantStore } from "./approvals.js";
import type { ChangeSetEngine } from "./changesets.js";
import { operationPolicy } from "./operation-policy.js";
import { invokeGuardedOperation } from "./operation-tools.js";
import type { OperationRegistry } from "./operations.js";
import type { RegisteredJobOperation } from "./scheduler.js";

// Jobs currently store an operation ID, not arbitrary arguments. Only operations
// accepting an empty object can run; their own schemas still validate the input.
export function createScheduledOperationResolver(options: {
  operations: OperationRegistry;
  approvals: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
}) {
  return (operationId: string): RegisteredJobOperation | undefined => {
    const op = options.operations.getMetadata(operationId);
    if (!op) return undefined;
    return {
      operationId,
      hasWrites: !operationPolicy(op.effectiveRiskLevel).isReadOnly,
      async execute(ctx) {
        const result = await invokeGuardedOperation({
          ...options,
          operationId,
          rawInput: {},
          scope: op.system,
          jobRunId: ctx.runId,
          signal: ctx.signal,
          principal: {
            kind: "scheduler",
            actorId: `scheduler:${ctx.jobId}`,
            ownerActorId: ctx.ownerActorId,
            grantId: ctx.grantId,
            scopes: [op.system],
          },
        });
        if (result.deferredToApproval) return { status: "waiting_approval" };
        if (result.outcome !== "confirmed")
          return {
            status: result.outcome === "unknown" ? "interrupted_unknown" : "failed",
            errorMessage: result.summaryText,
          };
      },
    };
  };
}
