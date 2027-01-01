import { randomUUID } from "node:crypto";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { AppError } from "../errors.js";
import type { CanonicalUri, FindingSeverity, FindingStatus } from "../types/primitives.js";
import { clampLimit, nowIso, parseJsonOrNull } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import type { DomainDb } from "./storage/db.js";
import { findings } from "./storage/schema/index.js";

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

type FindingRow = typeof findings.$inferSelect;

const ALLOWED_FINDING_TRANSITIONS: Readonly<Record<FindingStatus, ReadonlySet<FindingStatus>>> = {
  open: new Set(["ack", "resolved", "ignored"]),
  ack: new Set(["open", "resolved", "ignored"]),
  resolved: new Set(["open"]),
  ignored: new Set(["open"]),
};

function rowToFinding(row: FindingRow): FindingRecord {
  return {
    findingId: row.findingId,
    extensionId: row.extensionId,
    checkId: row.checkId,
    entityUri: (row.entityUri as CanonicalUri | null) ?? null,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    dedupeKey: row.dedupeKey,
    jobRunId: row.jobRunId,
    detail: parseJsonOrNull<Record<string, unknown>>(row.detailJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createFindingStore(
  domainDb: DomainDb,
  options: { audit?: AuditLogger; now?: () => number } = {},
): FindingStore {
  const now = options.now ?? (() => Date.now());

  const getByDedupe = (dedupeKey: string): FindingRecord | null => {
    const row = domainDb.orm.select().from(findings).where(eq(findings.dedupeKey, dedupeKey)).get();
    return row ? rowToFinding(row) : null;
  };

  const getById = (findingId: string): FindingRecord | null => {
    const row = domainDb.orm.select().from(findings).where(eq(findings.findingId, findingId)).get();
    return row ? rowToFinding(row) : null;
  };

  return {
    upsert: (input) => {
      const currentIso = nowIso(now);
      const detailJson = input.detail ? JSON.stringify(input.detail) : null;
      domainDb.orm
        .insert(findings)
        .values({
          findingId: randomUUID(),
          extensionId: input.extensionId,
          checkId: input.checkId,
          entityUri: input.entityUri ?? null,
          severity: input.severity,
          status: "open",
          summary: input.summary,
          dedupeKey: input.dedupeKey,
          jobRunId: input.jobRunId ?? null,
          detailJson,
          createdAt: currentIso,
          updatedAt: currentIso,
        })
        .onConflictDoUpdate({
          target: findings.dedupeKey,
          set: {
            severity: input.severity,
            summary: input.summary,
            jobRunId: input.jobRunId ?? null,
            detailJson,
            updatedAt: currentIso,
          },
        })
        .run();
      const record = getByDedupe(input.dedupeKey);
      if (!record) throw new AppError("INTERNAL", "Failed to load upserted finding");
      return record;
    },

    list: (filters) => {
      const conditions: SQL[] = [];
      if (filters?.status) conditions.push(eq(findings.status, filters.status));
      if (filters?.severity) conditions.push(eq(findings.severity, filters.severity));
      if (filters?.entityUri) conditions.push(eq(findings.entityUri, filters.entityUri));
      if (filters?.extensionId) conditions.push(eq(findings.extensionId, filters.extensionId));

      const limit = clampLimit(filters?.limit);
      const base = domainDb.orm.select().from(findings);
      const rows = (conditions.length > 0 ? base.where(and(...conditions)) : base)
        .orderBy(desc(findings.updatedAt))
        .limit(limit)
        .all();
      return rows.map(rowToFinding);
    },

    transitionStatus: ({ findingId, status, actorId }) => {
      const existing = getById(findingId);
      if (!existing) throw new AppError("NOT_FOUND", `Finding not found: ${findingId}`);
      if (existing.status === status) return existing;
      if (!ALLOWED_FINDING_TRANSITIONS[existing.status].has(status)) {
        throw new AppError(
          "CONFLICT",
          `Invalid finding status transition: "${existing.status}" -> "${status}"`,
        );
      }
      domainDb.orm
        .update(findings)
        .set({ status, updatedAt: nowIso(now) })
        .where(eq(findings.findingId, findingId))
        .run();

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
