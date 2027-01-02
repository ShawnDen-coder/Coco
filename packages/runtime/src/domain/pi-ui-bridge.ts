import type {
  CanonicalUri,
  DiffEntry,
  PersistentApprovalKind,
  RiskLevel,
  ScheduleDraft,
} from "../types/primitives.js";
import type { PersistentApprovalRecord, PersistentApprovalStore } from "./approvals.js";
import { computeCanonicalArgsHash, sanitizeInline } from "./canonical.js";

export interface ConfirmPromptRequest {
  kind?: PersistentApprovalKind;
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
  scheduleDraft?: ScheduleDraft;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ConfirmWithIdResult {
  approved: boolean;
  approvalId?: string;
  appliedJobId?: string;
}

export interface HeadlessUiBridge {
  confirm(req: ConfirmPromptRequest): Promise<boolean>;
  confirmWithId?(req: ConfirmPromptRequest): Promise<ConfirmWithIdResult>;
  notifySettled(approvalId: string, approved: boolean, appliedJobId?: string): void;
  denyAllPending(): void;
}

/**
 * Headless adapter mapping Pi `ctx.ui.confirm(...)` calls onto Coco's persistent
 * approval store and event stream. Always fails closed on deny, timeout, abort, or dispose.
 */
export function createHeadlessUiBridge(options: {
  approvals: PersistentApprovalStore;
  defaultTimeoutMs: number;
  onApprovalCreated?: (
    record: PersistentApprovalRecord,
    meta?: { scheduleDraft?: ScheduleDraft },
  ) => void;
  onApprovalSettled?: (approvalId: string, decision: "approve" | "deny" | "timeout") => void;
}): HeadlessUiBridge {
  const waiters = new Map<
    string,
    {
      timer: NodeJS.Timeout;
      resolve: (result: {
        decision: "approve" | "deny" | "timeout";
        appliedJobId?: string;
      }) => void;
    }
  >();

  const settleWaiter = (
    approvalId: string,
    decision: "approve" | "deny" | "timeout",
    appliedJobId?: string,
  ) => {
    const entry = waiters.get(approvalId);
    if (!entry) return;
    clearTimeout(entry.timer);
    waiters.delete(approvalId);
    entry.resolve({ decision, appliedJobId });
    options.onApprovalSettled?.(approvalId, decision);
  };

  const confirmWithId = async (req: ConfirmPromptRequest): Promise<ConfirmWithIdResult> => {
    if (req.signal?.aborted) return { approved: false };
    const timeoutMs = req.timeoutMs ?? options.defaultTimeoutMs;
    const record = options.approvals.create({
      kind: req.kind ?? "tool_call",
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

    const settled = await new Promise<{
      decision: "approve" | "deny" | "timeout";
      appliedJobId?: string;
    }>((resolve) => {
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
        resolve: (result) => {
          req.signal?.removeEventListener("abort", onAbort);
          resolve(result);
        },
      });
      // Notify only after registering the waiter so synchronous handlers can settle immediately.
      options.onApprovalCreated?.(record, { scheduleDraft: req.scheduleDraft });
    });

    return {
      approved: settled.decision === "approve",
      approvalId: record.approvalId,
      ...(settled.appliedJobId ? { appliedJobId: settled.appliedJobId } : {}),
    };
  };

  return {
    confirm: async (req) => (await confirmWithId(req)).approved,
    confirmWithId,

    notifySettled: (approvalId, approved, appliedJobId) => {
      settleWaiter(approvalId, approved ? "approve" : "deny", appliedJobId);
    },

    denyAllPending: () => {
      for (const approvalId of [...waiters.keys()]) {
        settleWaiter(approvalId, "deny");
      }
    },
  };
}
