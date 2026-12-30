import type { RpcActionHandler } from "./actions";
import { orpc } from "./orpc";

export function createRpcActionHandlers(sessionId: string): Record<string, RpcActionHandler> {
  return {
    "scheduler.triggerManual": async (params) => {
      if (typeof params?.jobId === "string") {
        await orpc.scheduler.triggerManual({ jobId: params.jobId });
      }
    },
    "finding.transitionStatus": async (params) => {
      if (
        typeof params?.findingId === "string" &&
        (params.status === "open" ||
          params.status === "ack" ||
          params.status === "resolved" ||
          params.status === "ignored")
      ) {
        await orpc.finding.transitionStatus({
          findingId: params.findingId,
          status: params.status,
        });
      }
    },
    "approval.resolve": async (params) => {
      if (
        typeof params?.approvalId === "string" &&
        typeof params?.targetScope === "string" &&
        (params.decision === "approve" || params.decision === "deny")
      ) {
        await orpc.approval.resolve({
          approvalId: params.approvalId,
          targetScope: params.targetScope,
          decision: params.decision,
          expectedCanonicalArgsHash:
            typeof params.expectedCanonicalArgsHash === "string"
              ? params.expectedCanonicalArgsHash
              : undefined,
        });
      }
    },
    "changeset.settleUnknown": async (params) => {
      if (
        typeof params?.changesetId === "string" &&
        typeof params?.stepId === "string" &&
        (params.resolution === "confirmed" || params.resolution === "rejected")
      ) {
        await orpc.changeset.settleUnknown({
          changesetId: params.changesetId,
          stepId: params.stepId,
          resolution: params.resolution,
        });
      }
    },
    "action.runUi": async (params, action) => {
      const actionId =
        action?.actionId ?? (typeof params?.actionId === "string" ? params.actionId : undefined);
      const actionType =
        action?.operationId ??
        (typeof params?.actionType === "string" ? params.actionType : undefined);
      if (!actionId || !actionType || !sessionId) {
        return undefined;
      }
      const rawParams =
        action?.params ??
        (params?.params && typeof params.params === "object"
          ? (params.params as Record<string, unknown>)
          : undefined);
      return await orpc.action.runUi({
        sessionId,
        actionId,
        actionType,
        cardId: action?.cardId,
        operationId: action?.operationId,
        targetScope: action?.targetScope,
        entityUris: action?.entityUris,
        expectedPreimageHash: action?.expectedPreimageHash,
        approvalId: action?.approvalId,
        label: action?.label,
        params: rawParams,
      });
    },
  };
}
