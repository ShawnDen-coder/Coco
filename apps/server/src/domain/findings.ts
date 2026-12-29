import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import type { AuditLogger } from "./audit.js";
import type { CanonicalUri } from "./entity.js";
import type { DomainDb } from "./storage/db.js";

export type FindingSeverity = "info" | "warning" | "critical";
export type FindingStatus = "open" | "ack" | "resolved" | "ignored";

export interface FindingRecord {
  findingId: string;
  extensionId: string;
  checkId: string;
  entityUri: CanonicalUri | null;
  severity: FindingSeverity;
  status: FindingStatus;
  summary: string;
  dedupeKey: string;
  jobRunId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface FindingStore {
  upsert(input: {
    extensionId: string;
    checkId: string;
    entityUri?: CanonicalUri;
    severity: FindingSeverity;
    summary: string;
    dedupeKey: string;
    jobRunId?: string;
    detail?: Record<string, unknown>;
  }): FindingRecord;
  list(filters?: {
    status?: FindingStatus;
    severity?: FindingSeverity;
    entityUri?: string;
    extensionId?: string;
    limit?: number;
  }): FindingRecord[];
  transitionStatus(input: {
    findingId: string;
    status: FindingStatus;
    actorId: string;
  }): FindingRecord;
}

interface FindingRow {
  finding_id: string;
  extension_id: string;
  check_id: string;
  entity_uri: string | null;
  severity: FindingSeverity;
  status: FindingStatus;
  summary: string;
  dedupe_key: string;
  job_run_id: string | null;
  detail_json: string | null;
  created_at: string;
  updated_at: string;
}

function rowToFinding(row: FindingRow): FindingRecord {
  return {
    findingId: row.finding_id,
    extensionId: row.extension_id,
    checkId: row.check_id,
    entityUri: (row.entity_uri as CanonicalUri | null) ?? null,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    dedupeKey: row.dedupe_key,
    jobRunId: row.job_run_id,
    detail: row.detail_json ? (JSON.parse(row.detail_json) as Record<string, unknown>) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createFindingStore(
  domainDb: DomainDb,
  options: { audit?: AuditLogger; now?: () => number } = {},
): FindingStore {
  const now = options.now ?? (() => Date.now());

  const getByDedupe = (dedupeKey: string): FindingRecord | null => {
    const row = domainDb.db
      .prepare("SELECT * FROM findings WHERE dedupe_key = ?")
      .get(dedupeKey) as unknown as FindingRow | undefined;
    return row ? rowToFinding(row) : null;
  };

  const getById = (findingId: string): FindingRecord | null => {
    const row = domainDb.db
      .prepare("SELECT * FROM findings WHERE finding_id = ?")
      .get(findingId) as unknown as FindingRow | undefined;
    return row ? rowToFinding(row) : null;
  };

  return {
    upsert: (input) => {
      const nowIso = new Date(now()).toISOString();
      const findingId = randomUUID();
      domainDb.db
        .prepare(
          `INSERT INTO findings (
            finding_id, extension_id, check_id, entity_uri, severity, status,
            summary, dedupe_key, job_run_id, detail_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)
          ON CONFLICT(dedupe_key) DO UPDATE SET
            severity = excluded.severity,
            summary = excluded.summary,
            job_run_id = excluded.job_run_id,
            detail_json = excluded.detail_json,
            updated_at = excluded.updated_at`,
        )
        .run(
          findingId,
          input.extensionId,
          input.checkId,
          input.entityUri ?? null,
          input.severity,
          input.summary,
          input.dedupeKey,
          input.jobRunId ?? null,
          input.detail ? JSON.stringify(input.detail) : null,
          nowIso,
          nowIso,
        );
      const record = getByDedupe(input.dedupeKey);
      if (!record) throw new AppError("INTERNAL", "Failed to load upserted finding");
      return record;
    },

    list: (filters) => {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (filters?.status) {
        clauses.push("status = ?");
        params.push(filters.status);
      }
      if (filters?.severity) {
        clauses.push("severity = ?");
        params.push(filters.severity);
      }
      if (filters?.entityUri) {
        clauses.push("entity_uri = ?");
        params.push(filters.entityUri);
      }
      if (filters?.extensionId) {
        clauses.push("extension_id = ?");
        params.push(filters.extensionId);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const limit = Math.max(1, Math.min(Math.trunc(filters?.limit ?? 100), 500));
      const rows = domainDb.db
        .prepare(`SELECT * FROM findings ${where} ORDER BY updated_at DESC LIMIT ?`)
        .all(...params, limit) as unknown as FindingRow[];
      return rows.map(rowToFinding);
    },

    transitionStatus: ({ findingId, status, actorId }) => {
      const existing = getById(findingId);
      if (!existing) throw new AppError("NOT_FOUND", `Finding not found: ${findingId}`);
      const nowIso = new Date(now()).toISOString();
      domainDb.db
        .prepare("UPDATE findings SET status = ?, updated_at = ? WHERE finding_id = ?")
        .run(status, nowIso, findingId);

      options.audit?.record({
        actorId,
        action: "finding.transitionStatus",
        targetUri: existing.entityUri ?? `coco:finding:${findingId}`,
        outcome: "ok",
        detail: { findingId, from: existing.status, to: status },
      });

      const updated = getById(findingId);
      if (!updated) throw new AppError("INTERNAL", "Failed to load updated finding");
      return updated;
    },
  };
}
