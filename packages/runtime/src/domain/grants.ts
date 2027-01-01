import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { AppError } from "../errors.js";
import type { RiskLevel } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import { hasRole, type UserPrincipal } from "./auth.js";
import { isRiskAtMost } from "./canonical.js";
import type { DomainDb } from "./storage/db.js";
import { standingGrants } from "./storage/schema/index.js";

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
  revoke(grantId: string, actorId: string, actor?: UserPrincipal): boolean;
  evaluate(input: {
    grantId: string;
    operationId: string;
    scope: string;
    riskLevel: RiskLevel;
    affectedRows: number;
  }): { allowed: boolean; reason?: string };
}

type GrantRow = typeof standingGrants.$inferSelect;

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

/**
 * SQLite-backed least-privilege standing grant store via Drizzle ORM.
 */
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

    revoke: (grantId, actorId, actor) => {
      const existing = getById(grantId);
      if (!existing || existing.revokedAt) return false;
      if (actor && existing.ownerActorId !== actor.actorId && !hasRole(actor, "admin")) {
        options.audit?.record({
          actorId,
          ownerActorId: existing.ownerActorId,
          grantId,
          action: "grant.revoke",
          targetUri: `coco:grant:${grantId}`,
          outcome: "denied",
          detail: { reason: "not_owner_or_admin" },
        });
        throw new AppError("UNAUTHORIZED", "Only the grant owner or an admin can revoke a grant");
      }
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
          ownerActorId: existing.ownerActorId,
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
