import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lte, type SQL } from "drizzle-orm";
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
import { isRiskAtMost } from "./canonical.js";
import type { DomainDb } from "./storage/db.js";
import { approvals, standingGrants } from "./storage/schema.js";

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

export interface StandingGrantRecord {
  grantId: string;
  ownerActorId: string;
  allowedOperationIds: string[];
  allowedScopes: string[];
  maxRiskLevel: "read" | "draft_write";
  maxAffectedRows: number;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface StandingGrantStore {
  create(input: {
    ownerActorId: string;
    allowedOperationIds: string[];
    allowedScopes: string[];
    maxRiskLevel: "read" | "draft_write";
    maxAffectedRows: number;
    ttlMs: number;
  }): StandingGrantRecord;
  get(grantId: string): StandingGrantRecord | null;
  list(ownerActorId?: string): StandingGrantRecord[];
  revoke(grantId: string, actorId: string): boolean;
  evaluate(input: {
    grantId: string;
    operationId: string;
    scope: string;
    riskLevel: RiskLevel;
    affectedRows: number;
  }): { allowed: boolean; reason?: string };
}

type ApprovalRow = typeof approvals.$inferSelect;
type GrantRow = typeof standingGrants.$inferSelect;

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

function rowToGrant(row: GrantRow): StandingGrantRecord {
  return {
    grantId: row.grantId,
    ownerActorId: row.ownerActorId,
    allowedOperationIds: JSON.parse(row.allowedOperationsJson) as string[],
    allowedScopes: JSON.parse(row.allowedScopesJson) as string[],
    maxRiskLevel: row.maxRiskLevel,
    maxAffectedRows: row.maxAffectedRows,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

export function defaultRequiredRole(riskLevel: RiskLevel): Role {
  if (riskLevel === "prod_write" || riskLevel === "destructive") return "approver";
  return "operator";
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
      return domainDb.runTransaction(() => {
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
          throw new AppError("UNAUTHORIZED", "Approval targetScope mismatch");
        }
        if (!hasRole(input.actor, existing.requiredRole)) {
          options.audit?.record({
            actorId: input.actor.actorId,
            action: "approval.resolve",
            targetUri: `coco:approval:${existing.approvalId}`,
            outcome: "denied",
            detail: { reason: "insufficient_role", requiredRole: existing.requiredRole },
          });
          throw new AppError(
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
          throw new AppError("CONFLICT", "Approval has expired");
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

export function createStandingGrantStore(
  domainDb: DomainDb,
  options: { audit?: AuditLogger; now?: () => number } = {},
): StandingGrantStore {
  const now = options.now ?? (() => Date.now());

  const getById = (grantId: string): StandingGrantRecord | null => {
    const row = domainDb.orm
      .select()
      .from(standingGrants)
      .where(eq(standingGrants.grantId, grantId))
      .get();
    return row ? rowToGrant(row) : null;
  };

  return {
    create: (input) => {
      if (input.maxAffectedRows < 0 || !Number.isInteger(input.maxAffectedRows)) {
        throw new AppError("BAD_REQUEST", "maxAffectedRows must be a non-negative integer");
      }
      if (input.ttlMs <= 0) {
        throw new AppError("BAD_REQUEST", "ttlMs must be positive");
      }
      const grantId = randomUUID();
      const nowMs = now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + input.ttlMs).toISOString();

      domainDb.orm
        .insert(standingGrants)
        .values({
          grantId,
          ownerActorId: input.ownerActorId,
          allowedOperationsJson: JSON.stringify(input.allowedOperationIds),
          allowedScopesJson: JSON.stringify(input.allowedScopes),
          maxRiskLevel: input.maxRiskLevel,
          maxAffectedRows: input.maxAffectedRows,
          expiresAt,
          createdAt,
        })
        .run();

      options.audit?.record({
        actorId: input.ownerActorId,
        grantId,
        action: "grant.create",
        targetUri: `coco:grant:${grantId}`,
        outcome: "ok",
        detail: {
          maxRiskLevel: input.maxRiskLevel,
          maxAffectedRows: input.maxAffectedRows,
          expiresAt,
        },
      });

      const created = getById(grantId);
      if (!created) throw new AppError("INTERNAL", "Failed to load created standing grant");
      return created;
    },

    get: getById,

    list: (ownerActorId) => {
      const base = domainDb.orm.select().from(standingGrants);
      const rows = (ownerActorId ? base.where(eq(standingGrants.ownerActorId, ownerActorId)) : base)
        .orderBy(desc(standingGrants.createdAt))
        .all();
      return rows.map(rowToGrant);
    },

    revoke: (grantId, actorId) => {
      const currentIso = nowIso(now);
      const res = domainDb.orm
        .update(standingGrants)
        .set({ revokedAt: currentIso })
        .where(and(eq(standingGrants.grantId, grantId), isNull(standingGrants.revokedAt)))
        .run();
      const ok = Number(res.changes) > 0;
      if (ok) {
        options.audit?.record({
          actorId,
          grantId,
          action: "grant.revoke",
          targetUri: `coco:grant:${grantId}`,
          outcome: "ok",
        });
      }
      return ok;
    },

    evaluate: ({ grantId, operationId, scope, riskLevel, affectedRows }) => {
      const grant = getById(grantId);
      if (!grant) return { allowed: false, reason: "Grant not found" };
      if (grant.revokedAt) return { allowed: false, reason: "Grant has been revoked" };
      if (Date.parse(grant.expiresAt) <= now()) return { allowed: false, reason: "Grant expired" };
      if (
        !grant.allowedOperationIds.includes("*") &&
        !grant.allowedOperationIds.includes(operationId)
      ) {
        return { allowed: false, reason: `Operation "${operationId}" not permitted by grant` };
      }
      if (!grant.allowedScopes.includes("*") && !grant.allowedScopes.includes(scope)) {
        return { allowed: false, reason: `Scope "${scope}" not permitted by grant` };
      }
      if (!isRiskAtMost(riskLevel, grant.maxRiskLevel)) {
        return {
          allowed: false,
          reason: `Risk "${riskLevel}" exceeds grant maxRiskLevel "${grant.maxRiskLevel}"`,
        };
      }
      if (affectedRows > grant.maxAffectedRows) {
        return {
          allowed: false,
          reason: `Affected rows (${affectedRows}) exceed grant limit (${grant.maxAffectedRows})`,
        };
      }
      return { allowed: true };
    },
  };
}
