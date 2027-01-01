import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { nowIso } from "../utils.js";
import { sanitizeInline } from "./canonical.js";
import type { DomainDb } from "./storage/db.js";
import { sessionContextReceipts } from "./storage/schema/index.js";

export type ContextReceiptOutcome = "applied" | "conflict" | "rejected" | "unknown";

export interface ContextReceiptRecord {
  receiptId: string;
  sessionId: string;
  actionId: string;
  entityUri: string;
  summary: string;
  outcome: ContextReceiptOutcome;
  newPreimageHash: string | null;
  createdAt: string;
  consumedAt: string | null;
}

export interface ContextReceiptStore {
  record(input: {
    sessionId: string;
    actionId: string;
    entityUris: string[];
    summary: string;
    outcome: ContextReceiptOutcome;
    newPreimageHash?: string;
  }): ContextReceiptRecord[];
  listPending(sessionId: string): ContextReceiptRecord[];
  markConsumed(receiptIds: string[]): number;
}

type ReceiptRow = typeof sessionContextReceipts.$inferSelect;

function rowToReceipt(row: ReceiptRow): ContextReceiptRecord {
  return {
    receiptId: row.receiptId,
    sessionId: row.sessionId,
    actionId: row.actionId,
    entityUri: row.entityUri,
    summary: row.summary,
    outcome: row.outcome as ContextReceiptOutcome,
    newPreimageHash: row.newPreimageHash,
    createdAt: row.createdAt,
    consumedAt: row.consumedAt,
  };
}

/**
 * Persists lightweight external mutation receipts per `(sessionId, entityUri)`
 * so the Agent learns about deterministic UI mutations on its next turn without
 * injecting synthetic user/assistant messages into the chat transcript.
 *
 * Unconsumed receipts for the same `(sessionId, entityUri)` are merged by keeping
 * the latest summary so repeated UI clicks never flood the prompt context.
 */
export function createContextReceiptStore(
  domainDb: DomainDb,
  options: { now?: () => number } = {},
): ContextReceiptStore {
  const now = options.now ?? (() => Date.now());

  return {
    record: (input) => {
      const targets =
        input.entityUris.length > 0
          ? [...new Set(input.entityUris)]
          : [`coco:ui:${input.actionId}`];
      const safeSummary = sanitizeInline(input.summary, 300);
      const createdAt = nowIso(now);

      return domainDb.runTransaction(() => {
        const stored: ContextReceiptRecord[] = [];
        for (const entityUri of targets) {
          // Merge strategy: keep only the latest unconsumed receipt per (sessionId, entityUri).
          const existing = domainDb.orm
            .select({ receiptId: sessionContextReceipts.receiptId })
            .from(sessionContextReceipts)
            .where(
              and(
                eq(sessionContextReceipts.sessionId, input.sessionId),
                eq(sessionContextReceipts.entityUri, entityUri),
                isNull(sessionContextReceipts.consumedAt),
              ),
            )
            .get();

          const receiptId = randomUUID();
          if (existing) {
            // A turn acknowledges only the version it actually read, even within one clock tick.
            domainDb.orm
              .update(sessionContextReceipts)
              .set({
                receiptId,
                actionId: input.actionId,
                summary: safeSummary,
                outcome: input.outcome,
                newPreimageHash: input.newPreimageHash ?? null,
                createdAt,
              })
              .where(eq(sessionContextReceipts.receiptId, existing.receiptId))
              .run();
            stored.push({
              receiptId,
              sessionId: input.sessionId,
              actionId: input.actionId,
              entityUri,
              summary: safeSummary,
              outcome: input.outcome,
              newPreimageHash: input.newPreimageHash ?? null,
              createdAt,
              consumedAt: null,
            });
          } else {
            domainDb.orm
              .insert(sessionContextReceipts)
              .values({
                receiptId,
                sessionId: input.sessionId,
                actionId: input.actionId,
                entityUri,
                summary: safeSummary,
                outcome: input.outcome,
                newPreimageHash: input.newPreimageHash ?? null,
                createdAt,
                consumedAt: null,
              })
              .run();
            stored.push({
              receiptId,
              sessionId: input.sessionId,
              actionId: input.actionId,
              entityUri,
              summary: safeSummary,
              outcome: input.outcome,
              newPreimageHash: input.newPreimageHash ?? null,
              createdAt,
              consumedAt: null,
            });
          }
        }
        return stored;
      });
    },

    listPending: (sessionId) => {
      const rows = domainDb.orm
        .select()
        .from(sessionContextReceipts)
        .where(
          and(
            eq(sessionContextReceipts.sessionId, sessionId),
            isNull(sessionContextReceipts.consumedAt),
          ),
        )
        .orderBy(asc(sessionContextReceipts.createdAt))
        .all();
      return rows.map(rowToReceipt);
    },

    markConsumed: (receiptIds) => {
      if (receiptIds.length === 0) return 0;
      const consumedAt = nowIso(now);
      const res = domainDb.orm
        .update(sessionContextReceipts)
        .set({ consumedAt })
        .where(
          and(
            inArray(sessionContextReceipts.receiptId, receiptIds),
            isNull(sessionContextReceipts.consumedAt),
          ),
        )
        .run();
      return Number(res.changes);
    },
  };
}

export function formatContextReceiptsBlock(receipts: readonly ContextReceiptRecord[]): string {
  if (receipts.length === 0) return "";
  const lines = receipts.map((r) => {
    const hashSuffix = r.newPreimageHash ? ` (preimageHash=${r.newPreimageHash.slice(0, 12)})` : "";
    return `- [${r.outcome}] ${r.entityUri}: ${r.summary}${hashSuffix}`;
  });
  return [
    "[Recent UI Actions]",
    "The user triggered these deterministic UI operations since your last turn. Treat them as the latest ground truth:",
    ...lines,
  ].join("\n");
}
