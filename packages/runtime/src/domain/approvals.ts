import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lte, type SQL } from "drizzle-orm";
import { DEFAULT_APPROVAL_TTL_MS } from "../constants.js";
import { AppError } from "../errors.js";
import type {
  ApprovalDecisionChoice,
  CanonicalUri,
  DiffEntry,
  PersistentApprovalKind,
  PersistentApprovalStatus,
  RiskLevel,
  Role,
} from "../types/primitives.js";
import { clampLimit, nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import { hasRole, type UserPrincipal } from "./auth.js";
import {
  createStandingGrantStore,
  type StandingGrantRecord,
  type StandingGrantStore,
} from "./grants.js";
import { type OperationPreview, sameWritePreview } from "./operations.js";
import type { DomainDb } from "./storage/db.js";
import { approvals } from "./storage/schema/index.js";

export { createStandingGrantStore, type StandingGrantRecord, type StandingGrantStore };

export interface PersistentApprovalRecord {
  approvalId: string;
  kind: PersistentApprovalKind;
  status: PersistentApprovalStatus;
  requesterActorId: string;
  ownerActorId: string | null;
  targetScope: string;
  sessionId: string | null;
  jobRunId: string | null;
  changesetId: string | null;
  entityUris: CanonicalUri[];
  riskLevel: RiskLevel;
  canonicalArgsHash: string;
  preimageHash: string | null;
  serverComputedDiff: DiffEntry[];
  requiredRole: Role;
  title: string | null;
  message: string | null;
  expiresAt: string;
  decidedByActorId: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
}

// UI actions retain the impact in their persisted request. A tool invocation
// keeps its original preview in memory until the bridge returns a decision.
export function matchesApprovedPreview(
  approved: PersistentApprovalRecord,
  preview: OperationPreview,
  expected: {
    kind: "operation" | "tool_call";
    sessionId?: string;
    requesterActorId: string;
    affectedRows: unknown;
  },
) {
  if (
    approved.kind !== expected.kind ||
    approved.sessionId !== (expected.sessionId ?? null) ||
    approved.requesterActorId !== expected.requesterActorId ||
    approved.preimageHash === null ||
    typeof expected.affectedRows !== "number"
  )
    return false;
  return sameWritePreview(
    {
      canonicalArgsHash: approved.canonicalArgsHash,
      preimageHash: approved.preimageHash,
      effectiveRiskLevel: approved.riskLevel,
      targetUris: approved.entityUris,
      affectedRows: expected.affectedRows,
      diffs: approved.serverComputedDiff,
    },
    preview,
  );
}

export interface CreateApprovalInput {
  kind: PersistentApprovalKind;
  requesterActorId: string;
  ownerActorId?: string;
  targetScope: string;
  sessionId?: string;
  jobRunId?: string;
  changesetId?: string;
  entityUris?: CanonicalUri[];
  riskLevel: RiskLevel;
  canonicalArgsHash: string;
  preimageHash?: string;
  serverComputedDiff?: DiffEntry[];
  requiredRole?: Role;
  title?: string;
  message?: string;
  ttlMs?: number;
}

export interface PersistentApprovalStore {
  create(input: CreateApprovalInput): PersistentApprovalRecord;
  get(approvalId: string): PersistentApprovalRecord | null;
  list(filters?: {
    status?: PersistentApprovalStatus;
    targetScope?: string;
    sessionId?: string;
    jobRunId?: string;
    limit?: number;
  }): PersistentApprovalRecord[];
  resolve(input: {
    approvalId: string;
    targetScope: string;
    actor: UserPrincipal;
    decision: ApprovalDecisionChoice;
    expectedCanonicalArgsHash?: string;
    reason?: string;
  }): PersistentApprovalRecord;
  markSuperseded(approvalId: string, reason: string): boolean;
  expireOverdue(nowMs?: number): number;
}

type ApprovalRow = typeof approvals.$inferSelect;

function rowToApproval(row: ApprovalRow): PersistentApprovalRecord {
  return {
    approvalId: row.approvalId,
    kind: row.kind,
    status: row.status,
    requesterActorId: row.requesterActorId,
    ownerActorId: row.ownerActorId,
    targetScope: row.targetScope,
    sessionId: row.sessionId,
    jobRunId: row.jobRunId,
    changesetId: row.changesetId,
    entityUris: JSON.parse(row.entityUrisJson) as CanonicalUri[],
    riskLevel: row.riskLevel,
    canonicalArgsHash: row.canonicalArgsHash,
    preimageHash: row.preimageHash,
    serverComputedDiff: JSON.parse(row.diffJson) as DiffEntry[],
    requiredRole: row.requiredRole,
    title: row.title,
    message: row.message,
    expiresAt: row.expiresAt,
    decidedByActorId: row.decidedByActorId,
    decidedAt: row.decidedAt,
    decisionReason: row.decisionReason,
    createdAt: row.createdAt,
  };
}

export function defaultRequiredRole(riskLevel: RiskLevel): Role {
  if (riskLevel === "prod_write" || riskLevel === "destructive") return "approver";
  return "operator";
}

/**
 * Shared fail-closed verification for executing against a persistent approval record.
 * Reused by `UiActionRegistry` and `ChangeSetEngine` so approval checks never drift.
 */
export function assertApprovalUsable(
  store: PersistentApprovalStore,
  approvalId: string,
  expected: {
    targetScope: string;
    actor?: UserPrincipal;
    changesetId?: string;
    canonicalArgsHash?: string;
    nowMs?: number;
  },
): PersistentApprovalRecord {
  const approval = store.get(approvalId);
  if (approval?.status !== "approved") {
    throw new AppError("UNAUTHORIZED", "Valid approved record is required to execute this action");
  }
  const nowMs = expected.nowMs ?? Date.now();
  if (Date.parse(approval.expiresAt) <= nowMs) {
    store.expireOverdue(nowMs);
    throw new AppError("CONFLICT", "Approval has expired");
  }
  if (approval.targetScope !== expected.targetScope) {
    throw new AppError("UNAUTHORIZED", "Approval scope does not match target scope");
  }
  if (
    expected.changesetId &&
    approval.changesetId &&
    approval.changesetId !== expected.changesetId
  ) {
    throw new AppError("UNAUTHORIZED", "Approval is bound to a different ChangeSet");
  }
  if (expected.actor && !hasRole(expected.actor, approval.requiredRole)) {
    throw new AppError(
      "UNAUTHORIZED",
      `Role "${approval.requiredRole}" is required to execute this action`,
    );
  }
  if (expected.canonicalArgsHash && approval.canonicalArgsHash !== expected.canonicalArgsHash) {
    throw new AppError(
      "CONFLICT",
      "Action parameters changed after approval (canonicalArgsHash mismatch)",
    );
  }
  return approval;
}

/**
 * SQLite-backed persistent approval ledger via Drizzle ORM.
 * Survives restarts, supports unattended scheduler deferrals, and enforces strict binding
 * across `(approvalId, targetScope, actor role, canonicalArgsHash)`.
 */
export function createPersistentApprovalStore(
  domainDb: DomainDb,
  options: { audit?: AuditLogger; now?: () => number } = {},
): PersistentApprovalStore {
  const now = options.now ?? (() => Date.now());

  const getById = (approvalId: string): PersistentApprovalRecord | null => {
    const row = domainDb.orm
      .select()
      .from(approvals)
      .where(eq(approvals.approvalId, approvalId))
      .get();
    return row ? rowToApproval(row) : null;
  };

  return {
    create: (input) => {
      const approvalId = randomUUID();
      const nowMs = now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + (input.ttlMs ?? DEFAULT_APPROVAL_TTL_MS)).toISOString();
      const requiredRole = input.requiredRole ?? defaultRequiredRole(input.riskLevel);

      domainDb.orm
        .insert(approvals)
        .values({
          approvalId,
          kind: input.kind,
          status: "pending",
          requesterActorId: input.requesterActorId,
          ownerActorId: input.ownerActorId ?? null,
          targetScope: input.targetScope,
          sessionId: input.sessionId ?? null,
          jobRunId: input.jobRunId ?? null,
          changesetId: input.changesetId ?? null,
          entityUrisJson: JSON.stringify(input.entityUris ?? []),
          riskLevel: input.riskLevel,
          canonicalArgsHash: input.canonicalArgsHash,
          preimageHash: input.preimageHash ?? null,
          diffJson: JSON.stringify(input.serverComputedDiff ?? []),
          requiredRole,
          title: input.title ?? null,
          message: input.message ?? null,
          expiresAt,
          createdAt,
        })
        .run();

      const record = getById(approvalId);
      if (!record) throw new AppError("INTERNAL", "Failed to load created approval");
      return record;
    },

    get: getById,

    list: (filters) => {
      const conditions: SQL[] = [];
      if (filters?.status) conditions.push(eq(approvals.status, filters.status));
      if (filters?.targetScope) conditions.push(eq(approvals.targetScope, filters.targetScope));
      if (filters?.sessionId) conditions.push(eq(approvals.sessionId, filters.sessionId));
      if (filters?.jobRunId) conditions.push(eq(approvals.jobRunId, filters.jobRunId));

      const limit = clampLimit(filters?.limit);
      const base = domainDb.orm.select().from(approvals);
      const rows = (conditions.length > 0 ? base.where(and(...conditions)) : base)
        .orderBy(desc(approvals.createdAt))
        .limit(limit)
        .all();
      return rows.map(rowToApproval);
    },

    resolve: (input) => {
      // Business denials must commit their audit/expiry writes before surfacing the error.
      const result = domainDb.runTransaction(() => {
        const existing = getById(input.approvalId);
        if (!existing) {
          throw new AppError("NOT_FOUND", `Approval not found: ${input.approvalId}`);
        }
        if (existing.targetScope !== input.targetScope) {
          options.audit?.record({
            actorId: input.actor.actorId,
            action: "approval.resolve",
            targetUri: `coco:approval:${existing.approvalId}`,
            outcome: "denied",
            detail: { reason: "scope_mismatch", expectedScope: existing.targetScope },
          });
          return new AppError("UNAUTHORIZED", "Approval targetScope mismatch");
        }
        if (!hasRole(input.actor, existing.requiredRole)) {
          options.audit?.record({
            actorId: input.actor.actorId,
            action: "approval.resolve",
            targetUri: `coco:approval:${existing.approvalId}`,
            outcome: "denied",
            detail: { reason: "insufficient_role", requiredRole: existing.requiredRole },
          });
          return new AppError(
            "UNAUTHORIZED",
            `Role "${existing.requiredRole}" is required to resolve this approval`,
          );
        }
        if (
          input.expectedCanonicalArgsHash &&
          existing.canonicalArgsHash !== input.expectedCanonicalArgsHash
        ) {
          throw new AppError("CONFLICT", "Approval canonicalArgsHash mismatch");
        }

        const currentIso = nowIso(now);
        if (existing.status !== "pending") {
          throw new AppError("CONFLICT", `Approval is already ${existing.status}`);
        }
        if (Date.parse(existing.expiresAt) <= Date.parse(currentIso)) {
          domainDb.orm
            .update(approvals)
            .set({ status: "expired", decidedAt: currentIso })
            .where(eq(approvals.approvalId, existing.approvalId))
            .run();
          return new AppError("CONFLICT", "Approval has expired");
        }

        const nextStatus: PersistentApprovalStatus =
          input.decision === "approve" ? "approved" : "denied";
        const res = domainDb.orm
          .update(approvals)
          .set({
            status: nextStatus,
            decidedByActorId: input.actor.actorId,
            decidedAt: currentIso,
            decisionReason: input.reason ?? null,
          })
          .where(
            and(eq(approvals.approvalId, existing.approvalId), eq(approvals.status, "pending")),
          )
          .run();
        if (Number(res.changes) === 0) {
          throw new AppError("CONFLICT", "Approval could not be settled");
        }

        options.audit?.record({
          actorId: input.actor.actorId,
          ownerActorId: existing.ownerActorId ?? undefined,
          action: "approval.resolve",
          targetUri: `coco:approval:${existing.approvalId}`,
          outcome: "ok",
          detail: {
            decision: input.decision,
            targetScope: existing.targetScope,
            canonicalArgsHash: existing.canonicalArgsHash,
          },
        });

        const updated = getById(existing.approvalId);
        if (!updated) throw new AppError("INTERNAL", "Failed to load resolved approval");
        return updated;
      });
      if (result instanceof AppError) throw result;
      return result;
    },

    markSuperseded: (approvalId, reason) => {
      const currentIso = nowIso(now);
      const res = domainDb.orm
        .update(approvals)
        .set({
          status: "superseded",
          decidedAt: currentIso,
          decisionReason: reason,
        })
        .where(
          and(
            eq(approvals.approvalId, approvalId),
            inArray(approvals.status, ["pending", "approved"]),
          ),
        )
        .run();
      return Number(res.changes) > 0;
    },

    expireOverdue: (nowMs = now()) => {
      const currentIso = nowIso(() => nowMs);
      const res = domainDb.orm
        .update(approvals)
        .set({
          status: "expired",
          decidedAt: currentIso,
          decisionReason: "Expired automatically",
        })
        .where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, currentIso)))
        .run();
      return Number(res.changes);
    },
  };
}
