import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq, lte } from "drizzle-orm";
import {
  DEFAULT_SNAPSHOT_MAX_BYTES,
  DEFAULT_SNAPSHOT_PREVIEW_ROWS,
  DEFAULT_SNAPSHOT_TTL_MS,
} from "../constants.js";
import { AppError } from "../errors.js";
import { clampLimit, clampOffset, nowIso } from "../utils.js";
import type { DomainDb } from "./storage/db.js";
import { dataSnapshots } from "./storage/schema/index.js";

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
  readPage(
    dataRef: string,
    opts?: { offset?: number; limit?: number; assertSessionAccess?: (sessionId: string) => void },
  ): DataSnapshotPage;
  cleanupExpired(nowMs?: number): number;
}

/**
 * Bounded TTL snapshot store for structured tool payloads (`result.details.data` -> `dataRef`).
 * Keeps LLM responses compact while allowing Web/OpenUI clients to fetch authoritative pages via oRPC.
 */
export function createDataSnapshotStore(
  domainDb: DomainDb,
  options: { snapshotsDir: string; maxBytes?: number; defaultTtlMs?: number; now?: () => number },
): DataSnapshotStore {
  const maxBytes = options.maxBytes ?? DEFAULT_SNAPSHOT_MAX_BYTES;
  const defaultTtlMs = options.defaultTtlMs ?? DEFAULT_SNAPSHOT_TTL_MS;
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
      const preview = isArr ? data.slice(0, DEFAULT_SNAPSHOT_PREVIEW_ROWS) : data;
      const hasMore = isArr && data.length > DEFAULT_SNAPSHOT_PREVIEW_ROWS;

      writeFileSync(payloadPath, json, "utf8");
      try {
        domainDb.orm
          .insert(dataSnapshots)
          .values({
            dataRef,
            sessionId: sessionId ?? null,
            toolCallId: toolCallId ?? null,
            payloadPath,
            byteSize,
            rowCount,
            previewJson: JSON.stringify(preview),
            expiresAt,
            createdAt,
          })
          .run();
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
      const row = domainDb.orm
        .select()
        .from(dataSnapshots)
        .where(eq(dataSnapshots.dataRef, dataRef))
        .get();
      if (!row || Date.parse(row.expiresAt) <= now() || !existsSync(row.payloadPath)) {
        throw new AppError("NOT_FOUND", `Data snapshot not found or expired: ${dataRef}`);
      }
      if (row.sessionId) opts?.assertSessionAccess?.(row.sessionId);
      const parsed = JSON.parse(readFileSync(row.payloadPath, "utf8")) as unknown;
      const offset = clampOffset(opts?.offset);
      const limit = clampLimit(opts?.limit);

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
      const cutoff = nowIso(() => nowMs);
      const expired = domainDb.orm
        .select({
          dataRef: dataSnapshots.dataRef,
          payloadPath: dataSnapshots.payloadPath,
        })
        .from(dataSnapshots)
        .where(lte(dataSnapshots.expiresAt, cutoff))
        .all();

      for (const row of expired) {
        try {
          if (existsSync(row.payloadPath)) unlinkSync(row.payloadPath);
        } catch {
          // Continue removing remaining expired files and DB index rows.
        }
        domainDb.orm.delete(dataSnapshots).where(eq(dataSnapshots.dataRef, row.dataRef)).run();
      }
      return expired.length;
    },
  };
}
