import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { count, eq } from "drizzle-orm";
import type { DomainDb } from "./domain/storage/db.js";
import { sessionMeta } from "./domain/storage/schema/index.js";
import type { TurnAttention, TurnFailure } from "./rpc/types.js";
import { nowIso, parseJsonOrUndefined } from "./utils.js";

export interface InFlightTurnMeta {
  startedAt: string;
}

export interface SessionMetaEntry {
  ownerActorId?: string;
  entityUri?: string;
  archived?: boolean;
  pinned?: boolean;
  unread?: boolean;
  groupId?: string;
  pinnedHistoryId?: string;
  forkedFromSessionId?: string;
  forkedFromMessageId?: string;
  parentSessionId?: string;
  placement?: "side-panel";
  inFlightTurn?: InFlightTurnMeta;
  lastTurnFailure?: TurnFailure;
  lastTurnAttention?: TurnAttention;
}

export type SessionMetaMap = Record<string, SessionMetaEntry>;

const LEGACY_META_FILENAME = "sessions-meta.json";

type SessionMetaRow = typeof sessionMeta.$inferSelect;

function rowToEntry(row: SessionMetaRow): SessionMetaEntry {
  const entry: SessionMetaEntry = {};
  if (row.ownerActorId) entry.ownerActorId = row.ownerActorId;
  if (row.entityUri) entry.entityUri = row.entityUri;
  if (row.archived) entry.archived = true;
  if (row.pinned) entry.pinned = true;
  if (row.unread) entry.unread = true;
  if (row.groupId) entry.groupId = row.groupId;
  if (row.pinnedHistoryId) entry.pinnedHistoryId = row.pinnedHistoryId;
  if (row.forkedFromSessionId) entry.forkedFromSessionId = row.forkedFromSessionId;
  if (row.forkedFromMessageId) entry.forkedFromMessageId = row.forkedFromMessageId;
  if (row.parentSessionId) entry.parentSessionId = row.parentSessionId;
  if (row.placement === "side-panel") entry.placement = "side-panel";
  const inFlightTurn = parseJsonOrUndefined<InFlightTurnMeta>(row.inFlightTurnJson);
  if (inFlightTurn) entry.inFlightTurn = inFlightTurn;
  const lastTurnFailure = parseJsonOrUndefined<TurnFailure>(row.lastTurnFailureJson);
  if (lastTurnFailure) entry.lastTurnFailure = lastTurnFailure;
  const lastTurnAttention = parseJsonOrUndefined<TurnAttention>(row.lastTurnAttentionJson);
  if (lastTurnAttention) entry.lastTurnAttention = lastTurnAttention;
  return entry;
}

/**
 * SQLite-backed session metadata repository via Drizzle ORM.
 * Every mutation persists synchronously inside the local SQLite database and throws
 * on write errors so crash-recovery flags (`inFlightTurn`) are never silently dropped.
 */
export class SessionMetaStore {
  private readonly domainDb: DomainDb;
  private readonly legacySessionsDir?: string;

  constructor(domainDb: DomainDb, legacySessionsDir?: string) {
    this.domainDb = domainDb;
    this.legacySessionsDir = legacySessionsDir;
  }

  /**
   * Performs a one-time, non-destructive import of legacy `sessions-meta.json`
   * when the `session_meta` table is empty.
   */
  importLegacyIfEmpty(): number {
    if (!this.legacySessionsDir) return 0;
    const legacyPath = join(this.legacySessionsDir, LEGACY_META_FILENAME);
    if (!existsSync(legacyPath)) return 0;

    const countRow = this.domainDb.orm.select({ count: count() }).from(sessionMeta).get();
    if (Number(countRow?.count ?? 0) > 0) return 0;

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(legacyPath, "utf8"));
    } catch {
      return 0;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return 0;

    const entries = Object.entries(parsed as SessionMetaMap);
    if (entries.length === 0) return 0;

    return this.domainDb.runTransaction(() => {
      let imported = 0;
      for (const [sessionId, entry] of entries) {
        if (!entry || typeof entry !== "object") continue;
        this.writeEntry(sessionId, entry);
        imported += 1;
      }
      return imported;
    });
  }

  get(sessionId: string): SessionMetaEntry {
    const row = this.domainDb.orm
      .select()
      .from(sessionMeta)
      .where(eq(sessionMeta.sessionId, sessionId))
      .get();
    return row ? rowToEntry(row) : {};
  }

  entries(): Array<[string, SessionMetaEntry]> {
    const rows = this.domainDb.orm.select().from(sessionMeta).all();
    return rows.map((row) => [row.sessionId, rowToEntry(row)]);
  }

  set(sessionId: string, patch: Partial<SessionMetaEntry>): SessionMetaEntry {
    return this.domainDb.runTransaction(() => {
      const prev = this.get(sessionId);
      const next: SessionMetaEntry = { ...prev, ...patch };
      if (!next.ownerActorId) delete next.ownerActorId;
      if (!next.entityUri) delete next.entityUri;
      if (!next.archived) delete next.archived;
      if (!next.pinned) delete next.pinned;
      if (!next.unread) delete next.unread;
      if (!next.groupId) delete next.groupId;
      if (!next.pinnedHistoryId) delete next.pinnedHistoryId;
      if (!next.forkedFromSessionId) delete next.forkedFromSessionId;
      if (!next.forkedFromMessageId) delete next.forkedFromMessageId;
      if (!next.parentSessionId) delete next.parentSessionId;
      if (!next.placement) delete next.placement;
      if (!next.inFlightTurn) delete next.inFlightTurn;
      if (!next.lastTurnFailure) delete next.lastTurnFailure;
      if (!next.lastTurnAttention) delete next.lastTurnAttention;

      if (Object.keys(next).length === 0) {
        this.domainDb.orm.delete(sessionMeta).where(eq(sessionMeta.sessionId, sessionId)).run();
      } else {
        this.writeEntry(sessionId, next);
      }
      return next;
    });
  }

  delete(sessionId: string): void {
    this.domainDb.orm.delete(sessionMeta).where(eq(sessionMeta.sessionId, sessionId)).run();
  }

  clearGroup(groupId: string): string[] {
    return this.domainDb.runTransaction(() => {
      const affected = this.domainDb.orm
        .select({ sessionId: sessionMeta.sessionId })
        .from(sessionMeta)
        .where(eq(sessionMeta.groupId, groupId))
        .all()
        .map((row) => row.sessionId);
      if (affected.length === 0) return [];
      this.domainDb.orm
        .update(sessionMeta)
        .set({ groupId: null, updatedAt: nowIso() })
        .where(eq(sessionMeta.groupId, groupId))
        .run();
      return affected;
    });
  }

  async flush(): Promise<void> {
    this.domainDb.checkpoint();
  }

  private writeEntry(sessionId: string, entry: SessionMetaEntry): void {
    const values = {
      sessionId,
      ownerActorId: entry.ownerActorId ?? null,
      entityUri: entry.entityUri ?? null,
      archived: Boolean(entry.archived),
      pinned: Boolean(entry.pinned),
      unread: Boolean(entry.unread),
      groupId: entry.groupId ?? null,
      pinnedHistoryId: entry.pinnedHistoryId ?? null,
      forkedFromSessionId: entry.forkedFromSessionId ?? null,
      forkedFromMessageId: entry.forkedFromMessageId ?? null,
      parentSessionId: entry.parentSessionId ?? null,
      placement: entry.placement ?? null,
      inFlightTurnJson: entry.inFlightTurn ? JSON.stringify(entry.inFlightTurn) : null,
      lastTurnFailureJson: entry.lastTurnFailure ? JSON.stringify(entry.lastTurnFailure) : null,
      lastTurnAttentionJson: entry.lastTurnAttention
        ? JSON.stringify(entry.lastTurnAttention)
        : null,
      updatedAt: nowIso(),
    };
    this.domainDb.orm
      .insert(sessionMeta)
      .values(values)
      .onConflictDoUpdate({
        target: sessionMeta.sessionId,
        set: {
          ownerActorId: values.ownerActorId,
          entityUri: values.entityUri,
          archived: values.archived,
          pinned: values.pinned,
          unread: values.unread,
          groupId: values.groupId,
          pinnedHistoryId: values.pinnedHistoryId,
          forkedFromSessionId: values.forkedFromSessionId,
          forkedFromMessageId: values.forkedFromMessageId,
          parentSessionId: values.parentSessionId,
          placement: values.placement,
          inFlightTurnJson: values.inFlightTurnJson,
          lastTurnFailureJson: values.lastTurnFailureJson,
          lastTurnAttentionJson: values.lastTurnAttentionJson,
          updatedAt: values.updatedAt,
        },
      })
      .run();
  }
}
