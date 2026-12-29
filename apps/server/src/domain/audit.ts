import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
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
  sessionId?: string;
  toolCallId?: string;
  changesetId?: string;
  approvalId?: string;
  cliName?: string;
  cliVersion?: string;
  commandPath?: string;
  mode?: string;
  exitCode?: number | null;
  durationMs?: number;
  dataRef?: string;
  extraSecrets?: readonly string[];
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
  sessionId: string | null;
  toolCallId: string | null;
  changesetId: string | null;
  approvalId: string | null;
  cliName: string | null;
  cliVersion: string | null;
  commandPath: string | null;
  mode: string | null;
  exitCode: number | null;
  durationMs: number | null;
  dataRef: string | null;
}

export interface AuditListFilter {
  cliName?: string;
  sessionId?: string;
  outcome?: AuditOutcome;
  search?: string;
  limit?: number;
}

export interface AuditLogger {
  record(entry: AuditEntryInput): string;
  listRecent(limit?: number): AuditLogRow[];
  listFiltered(filter?: AuditListFilter): AuditLogRow[];
}

const REDACTED_KEYS = new Set([
  "apikey",
  "api_key",
  "token",
  "accesstoken",
  "access_token",
  "password",
  "secret",
  "authorization",
  "cookie",
  "set-cookie",
  "privatekey",
  "private_key",
  "credential",
  "credentials",
  "bearer",
  "scriptkey",
  "script_key",
]);

const VALUE_SECRET_PATTERNS: readonly RegExp[] = [
  /(\bBearer\s+)[^\s"',;]+/gi,
  /([?&](?:token|access_token|api_key|apikey|secret|password|sig|signature)=)[^&\s"',]+/gi,
  /((?:https?|wss?):\/\/[^/\s:@]+:)[^/\s@]+(@)/gi,
];

/**
 * Redacts explicit secret values and common token/credential patterns inside free-form
 * strings (stderr, CLI errors, URLs, logs) before persisting to SQLite or returning to LLMs.
 */
export function scrubSecretValues(text: string, extraSecrets: readonly string[] = []): string {
  let out = text;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
  }
  for (const pattern of VALUE_SECRET_PATTERNS) {
    if (pattern.source.includes(":\\/\\/")) {
      out = out.replace(pattern, "$1[REDACTED]$2");
    } else {
      out = out.replace(pattern, "$1[REDACTED]");
    }
  }
  return out;
}

function sanitizeValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  extraSecrets: readonly string[],
): unknown {
  if (typeof value === "string") {
    return scrubSecretValues(value, extraSecrets);
  }
  if (value === null || typeof value !== "object") return value;
  if (depth > 8) return "[TRUNCATED]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen, depth + 1, extraSecrets));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = sanitizeValue(entry, seen, depth + 1, extraSecrets);
    }
  }
  return out;
}

function sanitizeDetail(
  detail: Record<string, unknown> | undefined,
  extraSecrets: readonly string[] = [],
): Record<string, unknown> | undefined {
  if (!detail) return undefined;
  return sanitizeValue(detail, new WeakSet(), 0, extraSecrets) as Record<string, unknown>;
}

/**
 * Append-only SQLite audit log for governance, authentication, CLI executions, and mutations.
 * Applies both key-name redaction and value-level secret scrubbing defensively.
 */
export function createAuditLogger(domainDb: DomainDb): AuditLogger {
  return {
    record: (entry) => {
      const auditId = randomUUID();
      const secrets = entry.extraSecrets ?? [];
      const safeDetail = sanitizeDetail(entry.detail, secrets);
      const safeTargetUri = entry.targetUri ? scrubSecretValues(entry.targetUri, secrets) : null;
      domainDb.orm
        .insert(auditLogs)
        .values({
          auditId,
          ts: nowIso(),
          actorId: entry.actorId,
          ownerActorId: entry.ownerActorId ?? null,
          grantId: entry.grantId ?? null,
          action: entry.action,
          targetUri: safeTargetUri,
          outcome: entry.outcome,
          detailJson: safeDetail ? JSON.stringify(safeDetail) : null,
          sessionId: entry.sessionId ?? null,
          toolCallId: entry.toolCallId ?? null,
          changesetId: entry.changesetId ?? null,
          approvalId: entry.approvalId ?? null,
          cliName: entry.cliName ?? null,
          cliVersion: entry.cliVersion ?? null,
          commandPath: entry.commandPath ?? null,
          mode: entry.mode ?? null,
          exitCode: entry.exitCode ?? null,
          durationMs: entry.durationMs ?? null,
          dataRef: entry.dataRef ?? null,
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
        sessionId: row.sessionId,
        toolCallId: row.toolCallId,
        changesetId: row.changesetId,
        approvalId: row.approvalId,
        cliName: row.cliName,
        cliVersion: row.cliVersion,
        commandPath: row.commandPath,
        mode: row.mode,
        exitCode: row.exitCode,
        durationMs: row.durationMs,
        dataRef: row.dataRef,
      }));
    },
    listFiltered: (filter) => {
      const bounded = clampLimit(filter?.limit, DEFAULT_RUN_LIST_LIMIT);
      const clauses = [];
      if (filter?.cliName?.trim()) {
        clauses.push(eq(auditLogs.cliName, filter.cliName.trim()));
      }
      if (filter?.sessionId?.trim()) {
        clauses.push(eq(auditLogs.sessionId, filter.sessionId.trim()));
      }
      if (filter?.outcome) {
        clauses.push(eq(auditLogs.outcome, filter.outcome));
      }
      const query = domainDb.orm
        .select()
        .from(auditLogs)
        .where(clauses.length > 0 ? and(...clauses) : undefined)
        .orderBy(desc(auditLogs.ts), desc(sql`rowid`))
        .limit(bounded);
      const needle = filter?.search?.trim().toLowerCase() ?? "";
      return query
        .all()
        .map((row) => ({
          auditId: row.auditId,
          ts: row.ts,
          actorId: row.actorId,
          ownerActorId: row.ownerActorId,
          grantId: row.grantId,
          action: row.action,
          targetUri: row.targetUri,
          outcome: row.outcome,
          detail: row.detailJson ? (JSON.parse(row.detailJson) as Record<string, unknown>) : null,
          sessionId: row.sessionId,
          toolCallId: row.toolCallId,
          changesetId: row.changesetId,
          approvalId: row.approvalId,
          cliName: row.cliName,
          cliVersion: row.cliVersion,
          commandPath: row.commandPath,
          mode: row.mode,
          exitCode: row.exitCode,
          durationMs: row.durationMs,
          dataRef: row.dataRef,
        }))
        .filter((row) => {
          if (!needle) return true;
          return [
            row.action,
            row.actorId,
            row.cliName ?? "",
            row.commandPath ?? "",
            row.targetUri ?? "",
            row.sessionId ?? "",
            row.dataRef ?? "",
          ].some((part) => part.toLowerCase().includes(needle));
        });
    },
  };
}
