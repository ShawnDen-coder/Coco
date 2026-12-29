import { randomUUID } from "node:crypto";
import type { RiskLevel } from "../connectors/types.js";
import { AppError } from "../errors.js";
import type { AuditLogger } from "./audit.js";
import { hasRole, type Role, type UserPrincipal } from "./auth.js";
import { isRiskAtMost } from "./canonical.js";
import type { CanonicalUri } from "./entity.js";
import type { DiffEntry } from "./operations.js";
import type { DomainDb } from "./storage/db.js";

export type PersistentApprovalKind =
  "tool_call" | "operation" | "extension_change" | "schedule_change" | "business_gate";

export type PersistentApprovalStatus = "pending" | "approved" | "denied" | "expired" | "superseded";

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
    decision: "approve" | "deny";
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

interface ApprovalRow {
  approval_id: string;
  kind: PersistentApprovalKind;
  status: PersistentApprovalStatus;
  requester_actor_id: string;
  owner_actor_id: string | null;
  target_scope: string;
  session_id: string | null;
  job_run_id: string | null;
  changeset_id: string | null;
  entity_uris_json: string;
  risk_level: RiskLevel;
  canonical_args_hash: string;
  preimage_hash: string | null;
  diff_json: string;
  required_role: Role;
  title: string | null;
  message: string | null;
  expires_at: string;
  decided_by_actor_id: string | null;
  decided_at: string | null;
  decision_reason: string | null;
  created_at: string;
}

interface GrantRow {
  grant_id: string;
  owner_actor_id: string;
  allowed_operations_json: string;
  allowed_scopes_json: string;
  max_risk_level: "read" | "draft_write";
  max_affected_rows: number;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

function rowToApproval(row: ApprovalRow): PersistentApprovalRecord {
  return {
    approvalId: row.approval_id,
    kind: row.kind,
    status: row.status,
    requesterActorId: row.requester_actor_id,
    ownerActorId: row.owner_actor_id,
    targetScope: row.target_scope,
    sessionId: row.session_id,
    jobRunId: row.job_run_id,
    changesetId: row.changeset_id,
    entityUris: JSON.parse(row.entity_uris_json) as CanonicalUri[],
    riskLevel: row.risk_level,
    canonicalArgsHash: row.canonical_args_hash,
    preimageHash: row.preimage_hash,
    serverComputedDiff: JSON.parse(row.diff_json) as DiffEntry[],
    requiredRole: row.required_role,
    title: row.title,
    message: row.message,
    expiresAt: row.expires_at,
    decidedByActorId: row.decided_by_actor_id,
    decidedAt: row.decided_at,
    decisionReason: row.decision_reason,
    createdAt: row.created_at,
  };
}

function rowToGrant(row: GrantRow): StandingGrantRecord {
  return {
    grantId: row.grant_id,
    ownerActorId: row.owner_actor_id,
    allowedOperationIds: JSON.parse(row.allowed_operations_json) as string[],
    allowedScopes: JSON.parse(row.allowed_scopes_json) as string[],
    maxRiskLevel: row.max_risk_level,
    maxAffectedRows: row.max_affected_rows,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export function defaultRequiredRole(riskLevel: RiskLevel): Role {
  if (riskLevel === "prod_write" || riskLevel === "destructive") return "approver";
  return "operator";
}

/**
 * SQLite-backed persistent approval ledger.
 * Survives restarts, supports unattended scheduler deferrals, and enforces strict binding
 * across `(approvalId, targetScope, actor role, canonicalArgsHash)`.
 */
export function createPersistentApprovalStore(
  domainDb: DomainDb,
  options: { audit?: AuditLogger; now?: () => number } = {},
): PersistentApprovalStore {
  const now = options.now ?? (() => Date.now());

  const getById = (approvalId: string): PersistentApprovalRecord | null => {
    const row = domainDb.db
      .prepare("SELECT * FROM approvals WHERE approval_id = ?")
      .get(approvalId) as unknown as ApprovalRow | undefined;
    return row ? rowToApproval(row) : null;
  };

  return {
    create: (input) => {
      const approvalId = randomUUID();
      const nowMs = now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + (input.ttlMs ?? DEFAULT_APPROVAL_TTL_MS)).toISOString();
      const requiredRole = input.requiredRole ?? defaultRequiredRole(input.riskLevel);

      domainDb.db
        .prepare(
          `INSERT INTO approvals (
            approval_id, kind, status, requester_actor_id, owner_actor_id,
            target_scope, session_id, job_run_id, changeset_id, entity_uris_json,
            risk_level, canonical_args_hash, preimage_hash, diff_json, required_role,
            title, message, expires_at, created_at
          ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          approvalId,
          input.kind,
          input.requesterActorId,
          input.ownerActorId ?? null,
          input.targetScope,
          input.sessionId ?? null,
          input.jobRunId ?? null,
          input.changesetId ?? null,
          JSON.stringify(input.entityUris ?? []),
          input.riskLevel,
          input.canonicalArgsHash,
          input.preimageHash ?? null,
          JSON.stringify(input.serverComputedDiff ?? []),
          requiredRole,
          input.title ?? null,
          input.message ?? null,
          expiresAt,
          createdAt,
        );

      const record = getById(approvalId);
      if (!record) throw new AppError("INTERNAL", "Failed to load created approval");
      return record;
    },

    get: getById,

    list: (filters) => {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (filters?.status) {
        clauses.push("status = ?");
        params.push(filters.status);
      }
      if (filters?.targetScope) {
        clauses.push("target_scope = ?");
        params.push(filters.targetScope);
      }
      if (filters?.sessionId) {
        clauses.push("session_id = ?");
        params.push(filters.sessionId);
      }
      if (filters?.jobRunId) {
        clauses.push("job_run_id = ?");
        params.push(filters.jobRunId);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const limit = Math.max(1, Math.min(Math.trunc(filters?.limit ?? 100), 500));
      const rows = domainDb.db
        .prepare(`SELECT * FROM approvals ${where} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, limit) as unknown as ApprovalRow[];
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

        const nowIso = new Date(now()).toISOString();
        if (existing.status !== "pending") {
          throw new AppError("CONFLICT", `Approval is already ${existing.status}`);
        }
        if (Date.parse(existing.expiresAt) <= Date.parse(nowIso)) {
          domainDb.db
            .prepare(
              "UPDATE approvals SET status = 'expired', decided_at = ? WHERE approval_id = ?",
            )
            .run(nowIso, existing.approvalId);
          throw new AppError("CONFLICT", "Approval has expired");
        }

        const nextStatus: PersistentApprovalStatus =
          input.decision === "approve" ? "approved" : "denied";
        const res = domainDb.db
          .prepare(
            `UPDATE approvals
             SET status = ?,
                 decided_by_actor_id = ?,
                 decided_at = ?,
                 decision_reason = ?
             WHERE approval_id = ? AND status = 'pending'`,
          )
          .run(nextStatus, input.actor.actorId, nowIso, input.reason ?? null, existing.approvalId);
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
      const nowIso = new Date(now()).toISOString();
      const res = domainDb.db
        .prepare(
          `UPDATE approvals
           SET status = 'superseded', decided_at = COALESCE(decided_at, ?), decision_reason = ?
           WHERE approval_id = ? AND status IN ('pending', 'approved')`,
        )
        .run(nowIso, reason, approvalId);
      return Number(res.changes) > 0;
    },

    expireOverdue: (nowMs = now()) => {
      const nowIso = new Date(nowMs).toISOString();
      const res = domainDb.db
        .prepare(
          `UPDATE approvals
           SET status = 'expired', decided_at = ?, decision_reason = 'Expired automatically'
           WHERE status = 'pending' AND expires_at <= ?`,
        )
        .run(nowIso, nowIso);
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
    const row = domainDb.db
      .prepare("SELECT * FROM standing_grants WHERE grant_id = ?")
      .get(grantId) as unknown as GrantRow | undefined;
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

      domainDb.db
        .prepare(
          `INSERT INTO standing_grants (
            grant_id, owner_actor_id, allowed_operations_json, allowed_scopes_json,
            max_risk_level, max_affected_rows, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          grantId,
          input.ownerActorId,
          JSON.stringify(input.allowedOperationIds),
          JSON.stringify(input.allowedScopes),
          input.maxRiskLevel,
          input.maxAffectedRows,
          expiresAt,
          createdAt,
        );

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
      const rows = ownerActorId
        ? (domainDb.db
            .prepare(
              "SELECT * FROM standing_grants WHERE owner_actor_id = ? ORDER BY created_at DESC",
            )
            .all(ownerActorId) as unknown as GrantRow[])
        : (domainDb.db
            .prepare("SELECT * FROM standing_grants ORDER BY created_at DESC")
            .all() as unknown as GrantRow[]);
      return rows.map(rowToGrant);
    },

    revoke: (grantId, actorId) => {
      const nowIso = new Date(now()).toISOString();
      const res = domainDb.db
        .prepare(
          "UPDATE standing_grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL",
        )
        .run(nowIso, grantId);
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
