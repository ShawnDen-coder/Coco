import { randomUUID } from "node:crypto";
import type { DomainDb } from "./storage/db.js";

export type AuditOutcome = "ok" | "denied" | "error" | "unknown";

export interface AuditEntryInput {
  actorId: string;
  ownerActorId?: string;
  grantId?: string;
  action: string;
  targetUri?: string;
  outcome: AuditOutcome;
  detail?: Record<string, unknown>;
}

export interface AuditLogRow {
  auditId: string;
  ts: string;
  actorId: string;
  ownerActorId: string | null;
  grantId: string | null;
  action: string;
  targetUri: string | null;
  outcome: AuditOutcome;
  detail: Record<string, unknown> | null;
}

export interface AuditLogger {
  record(entry: AuditEntryInput): string;
  listRecent(limit?: number): AuditLogRow[];
}

const REDACTED_KEYS = new Set(["apikey", "api_key", "token", "accesstoken", "password", "secret"]);

function sanitizeDetail(
  detail: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!detail) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Append-only SQLite audit log for governance, authentication, and mutation actions.
 * Sensitive keys are redacted defensively even if a caller passes raw input metadata.
 */
export function createAuditLogger(domainDb: DomainDb): AuditLogger {
  const insertStmt = domainDb.db.prepare(`
    INSERT INTO audit_logs (
      audit_id,
      ts,
      actor_id,
      owner_actor_id,
      grant_id,
      action,
      target_uri,
      outcome,
      detail_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const listStmt = domainDb.db.prepare(`
    SELECT
      audit_id,
      ts,
      actor_id,
      owner_actor_id,
      grant_id,
      action,
      target_uri,
      outcome,
      detail_json
    FROM audit_logs
    ORDER BY ts DESC, rowid DESC
    LIMIT ?
  `);

  return {
    record: (entry) => {
      const auditId = randomUUID();
      const ts = new Date().toISOString();
      const safeDetail = sanitizeDetail(entry.detail);
      insertStmt.run(
        auditId,
        ts,
        entry.actorId,
        entry.ownerActorId ?? null,
        entry.grantId ?? null,
        entry.action,
        entry.targetUri ?? null,
        entry.outcome,
        safeDetail ? JSON.stringify(safeDetail) : null,
      );
      return auditId;
    },
    listRecent: (limit = 50) => {
      const bounded = Math.max(1, Math.min(Math.trunc(limit), 500));
      const rows = listStmt.all(bounded) as Array<{
        audit_id: string;
        ts: string;
        actor_id: string;
        owner_actor_id: string | null;
        grant_id: string | null;
        action: string;
        target_uri: string | null;
        outcome: AuditOutcome;
        detail_json: string | null;
      }>;
      return rows.map((row) => ({
        auditId: row.audit_id,
        ts: row.ts,
        actorId: row.actor_id,
        ownerActorId: row.owner_actor_id,
        grantId: row.grant_id,
        action: row.action,
        targetUri: row.target_uri,
        outcome: row.outcome,
        detail: row.detail_json ? (JSON.parse(row.detail_json) as Record<string, unknown>) : null,
      }));
    },
  };
}
