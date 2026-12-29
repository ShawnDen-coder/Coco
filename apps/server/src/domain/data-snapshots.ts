import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "../errors.js";
import type { DomainDb } from "./storage/db.js";

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PREVIEW_ROWS = 5;

export interface DataSnapshotRecord {
  dataRef: string;
  sessionId: string | null;
  toolCallId: string | null;
  byteSize: number;
  rowCount: number | null;
  preview: unknown;
  hasMore: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface DataSnapshotPage {
  dataRef: string;
  totalRows: number | null;
  offset: number;
  limit: number;
  hasMore: boolean;
  data: unknown;
}

export interface DataSnapshotStore {
  put(input: {
    sessionId?: string;
    toolCallId?: string;
    data: unknown;
    ttlMs?: number;
  }): DataSnapshotRecord;
  readPage(dataRef: string, opts?: { offset?: number; limit?: number }): DataSnapshotPage;
  cleanupExpired(nowMs?: number): number;
}

interface SnapshotRow {
  data_ref: string;
  session_id: string | null;
  tool_call_id: string | null;
  payload_path: string;
  byte_size: number;
  row_count: number | null;
  preview_json: string | null;
  expires_at: string;
  created_at: string;
}

/**
 * Bounded TTL snapshot store for structured tool payloads (`result.details.data` -> `dataRef`).
 * Keeps LLM responses compact while allowing Web/OpenUI clients to fetch authoritative pages via oRPC.
 */
export function createDataSnapshotStore(
  domainDb: DomainDb,
  options: { snapshotsDir: string; maxBytes?: number; defaultTtlMs?: number; now?: () => number },
): DataSnapshotStore {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? (() => Date.now());
  mkdirSync(options.snapshotsDir, { recursive: true });

  return {
    put: ({ sessionId, toolCallId, data, ttlMs }) => {
      const json = JSON.stringify(data);
      const byteSize = Buffer.byteLength(json, "utf8");
      if (byteSize > maxBytes) {
        throw new AppError(
          "BAD_REQUEST",
          `Structured tool snapshot exceeds max size (${byteSize} > ${maxBytes} bytes)`,
        );
      }
      const dataRef = `ref_${randomUUID()}`;
      const payloadPath = join(options.snapshotsDir, `${dataRef}.json`);
      const nowMs = now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + (ttlMs ?? defaultTtlMs)).toISOString();

      const isArr = Array.isArray(data);
      const rowCount = isArr ? data.length : null;
      const preview = isArr ? data.slice(0, DEFAULT_PREVIEW_ROWS) : data;
      const hasMore = isArr && data.length > DEFAULT_PREVIEW_ROWS;

      writeFileSync(payloadPath, json, "utf8");
      try {
        domainDb.db
          .prepare(
            `INSERT INTO data_snapshots (
              data_ref, session_id, tool_call_id, payload_path, byte_size,
              row_count, preview_json, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            dataRef,
            sessionId ?? null,
            toolCallId ?? null,
            payloadPath,
            byteSize,
            rowCount,
            JSON.stringify(preview),
            expiresAt,
            createdAt,
          );
      } catch (err) {
        try {
          unlinkSync(payloadPath);
        } catch {
          // Ignore cleanup errors.
        }
        throw err;
      }

      return {
        dataRef,
        sessionId: sessionId ?? null,
        toolCallId: toolCallId ?? null,
        byteSize,
        rowCount,
        preview,
        hasMore,
        expiresAt,
        createdAt,
      };
    },

    readPage: (dataRef, opts) => {
      const row = domainDb.db
        .prepare("SELECT * FROM data_snapshots WHERE data_ref = ?")
        .get(dataRef) as unknown as SnapshotRow | undefined;
      if (!row || Date.parse(row.expires_at) <= now() || !existsSync(row.payload_path)) {
        throw new AppError("NOT_FOUND", `Data snapshot not found or expired: ${dataRef}`);
      }
      const parsed = JSON.parse(readFileSync(row.payload_path, "utf8")) as unknown;
      const offset = Math.max(0, Math.trunc(opts?.offset ?? 0));
      const limit = Math.max(1, Math.min(Math.trunc(opts?.limit ?? 100), 500));

      if (Array.isArray(parsed)) {
        const sliced = parsed.slice(offset, offset + limit);
        return {
          dataRef,
          totalRows: parsed.length,
          offset,
          limit,
          hasMore: offset + sliced.length < parsed.length,
          data: sliced,
        };
      }

      return {
        dataRef,
        totalRows: null,
        offset: 0,
        limit: 1,
        hasMore: false,
        data: parsed,
      };
    },

    cleanupExpired: (nowMs = now()) => {
      const nowIso = new Date(nowMs).toISOString();
      const expired = domainDb.db
        .prepare("SELECT data_ref, payload_path FROM data_snapshots WHERE expires_at <= ?")
        .all(nowIso) as Array<{ data_ref: string; payload_path: string }>;

      for (const row of expired) {
        try {
          if (existsSync(row.payload_path)) unlinkSync(row.payload_path);
        } catch {
          // Continue removing remaining expired files and DB index rows.
        }
        domainDb.db.prepare("DELETE FROM data_snapshots WHERE data_ref = ?").run(row.data_ref);
      }
      return expired.length;
    },
  };
}
