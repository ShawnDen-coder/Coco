import type { RiskLevel } from "../connectors/types.js";
import type { PersistentApprovalRecord, PersistentApprovalStore } from "./approvals.js";
import { computeCanonicalArgsHash, sanitizeInline } from "./canonical.js";
import type { CanonicalUri } from "./entity.js";
import type { DiffEntry } from "./operations.js";

export interface ConfirmPromptRequest {
  title: string;
  message: string;
  targetScope: string;
  sessionId?: string;
  requesterActorId: string;
  ownerActorId?: string;
  riskLevel?: RiskLevel;
  entityUris?: CanonicalUri[];
  canonicalArgsHash?: string;
  preimageHash?: string;
  serverComputedDiff?: DiffEntry[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HeadlessUiBridge {
  confirm(req: ConfirmPromptRequest): Promise<boolean>;
  notifySettled(approvalId: string, approved: boolean): void;
  denyAllPending(): void;
}

/**
 * Headless adapter mapping Pi `ctx.ui.confirm(...)` calls onto Coco's persistent
 * approval store and SSE stream. Always fails closed on deny, timeout, abort, or dispose.
 */
export function createHeadlessUiBridge(options: {
  approvals: PersistentApprovalStore;
  defaultTimeoutMs: number;
  onApprovalCreated?: (record: PersistentApprovalRecord) => void;
  onApprovalSettled?: (approvalId: string, decision: "approve" | "deny" | "timeout") => void;
}): HeadlessUiBridge {
  const waiters = new Map<
    string,
    { timer: NodeJS.Timeout; resolve: (decision: "approve" | "deny" | "timeout") => void }
  >();

  const settleWaiter = (approvalId: string, decision: "approve" | "deny" | "timeout") => {
    const entry = waiters.get(approvalId);
    if (!entry) return;
    clearTimeout(entry.timer);
    waiters.delete(approvalId);
    entry.resolve(decision);
    options.onApprovalSettled?.(approvalId, decision);
  };

  return {
    confirm: async (req) => {
      if (req.signal?.aborted) return false;
      const timeoutMs = req.timeoutMs ?? options.defaultTimeoutMs;
      const record = options.approvals.create({
        kind: "tool_call",
        requesterActorId: req.requesterActorId,
        ownerActorId: req.ownerActorId,
        targetScope: req.targetScope,
        sessionId: req.sessionId,
        entityUris: req.entityUris,
        riskLevel: req.riskLevel ?? "draft_write",
        canonicalArgsHash:
          req.canonicalArgsHash ??
          computeCanonicalArgsHash({ title: req.title, message: req.message }),
        preimageHash: req.preimageHash,
        serverComputedDiff: req.serverComputedDiff,
        title: sanitizeInline(req.title, 160),
        message: sanitizeInline(req.message, 1000),
        ttlMs: timeoutMs,
      });

      options.onApprovalCreated?.(record);

      const decision = await new Promise<"approve" | "deny" | "timeout">((resolve) => {
        const timer = setTimeout(() => {
          options.approvals.expireOverdue();
          settleWaiter(record.approvalId, "timeout");
        }, timeoutMs);
        timer.unref?.();

        const onAbort = () => {
          options.approvals.markSuperseded(record.approvalId, "Request aborted");
          settleWaiter(record.approvalId, "deny");
        };
        req.signal?.addEventListener("abort", onAbort, { once: true });

        waiters.set(record.approvalId, {
          timer,
          resolve: (d) => {
            req.signal?.removeEventListener("abort", onAbort);
            resolve(d);
          },
        });
      });

      return decision === "approve";
    },

    notifySettled: (approvalId, approved) => {
      settleWaiter(approvalId, approved ? "approve" : "deny");
    },

    denyAllPending: () => {
      for (const approvalId of [...waiters.keys()]) {
        settleWaiter(approvalId, "deny");
      }
    },
  };
}
