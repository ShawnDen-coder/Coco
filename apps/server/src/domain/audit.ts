import { randomUUID } from "node:crypto";
import { desc, sql } from "drizzle-orm";
import { DEFAULT_RUN_LIST_LIMIT } from "../constants.js";
import { clampLimit, nowIso } from "../utils.js";
import type { DomainDb } from "./storage/db.js";
import { auditLogs } from "./storage/schema.js";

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
  return {
    record: (entry) => {
      const auditId = randomUUID();
      const safeDetail = sanitizeDetail(entry.detail);
      domainDb.orm
        .insert(auditLogs)
        .values({
          auditId,
          ts: nowIso(),
          actorId: entry.actorId,
          ownerActorId: entry.ownerActorId ?? null,
          grantId: entry.grantId ?? null,
          action: entry.action,
          targetUri: entry.targetUri ?? null,
          outcome: entry.outcome,
          detailJson: safeDetail ? JSON.stringify(safeDetail) : null,
        })
        .run();
      return auditId;
    },
    listRecent: (limit = DEFAULT_RUN_LIST_LIMIT) => {
      const bounded = clampLimit(limit, DEFAULT_RUN_LIST_LIMIT);
      const rows = domainDb.orm
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.ts), desc(sql`rowid`))
        .limit(bounded)
        .all();
      return rows.map((row) => ({
        auditId: row.auditId,
        ts: row.ts,
        actorId: row.actorId,
        ownerActorId: row.ownerActorId,
        grantId: row.grantId,
        action: row.action,
        targetUri: row.targetUri,
        outcome: row.outcome,
        detail: row.detailJson ? (JSON.parse(row.detailJson) as Record<string, unknown>) : null,
      }));
    },
  };
}
