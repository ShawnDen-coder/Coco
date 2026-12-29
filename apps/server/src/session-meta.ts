import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DomainDb } from "./domain/storage/db.js";
import type { TurnFailure } from "./rpc/types.js";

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
  inFlightTurn?: InFlightTurnMeta;
  lastTurnFailure?: TurnFailure;
}

export type SessionMetaMap = Record<string, SessionMetaEntry>;

const LEGACY_META_FILENAME = "sessions-meta.json";

interface SessionMetaRow {
  session_id: string;
  owner_actor_id: string | null;
  entity_uri: string | null;
  archived: number;
  pinned: number;
  unread: number;
  group_id: string | null;
  in_flight_turn_json: string | null;
  last_turn_failure_json: string | null;
}

function parseJsonField<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function rowToEntry(row: SessionMetaRow): SessionMetaEntry {
  const entry: SessionMetaEntry = {};
  if (row.owner_actor_id) entry.ownerActorId = row.owner_actor_id;
  if (row.entity_uri) entry.entityUri = row.entity_uri;
  if (row.archived) entry.archived = true;
  if (row.pinned) entry.pinned = true;
  if (row.unread) entry.unread = true;
  if (row.group_id) entry.groupId = row.group_id;
  const inFlightTurn = parseJsonField<InFlightTurnMeta>(row.in_flight_turn_json);
  if (inFlightTurn) entry.inFlightTurn = inFlightTurn;
  const lastTurnFailure = parseJsonField<TurnFailure>(row.last_turn_failure_json);
  if (lastTurnFailure) entry.lastTurnFailure = lastTurnFailure;
  return entry;
}

/**
 * SQLite-backed session metadata repository.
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

    const countRow = this.domainDb.db.prepare("SELECT COUNT(*) AS count FROM session_meta").get() as
      | { count?: number }
      | undefined;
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
    const row = this.domainDb.db
      .prepare("SELECT * FROM session_meta WHERE session_id = ?")
      .get(sessionId) as SessionMetaRow | undefined;
    return row ? rowToEntry(row) : {};
  }

  entries(): Array<[string, SessionMetaEntry]> {
    const rows = this.domainDb.db
      .prepare("SELECT * FROM session_meta")
      .all() as unknown as SessionMetaRow[];
    return rows.map((row) => [row.session_id, rowToEntry(row)]);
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
      if (!next.inFlightTurn) delete next.inFlightTurn;
      if (!next.lastTurnFailure) delete next.lastTurnFailure;

      if (Object.keys(next).length === 0) {
        this.domainDb.db.prepare("DELETE FROM session_meta WHERE session_id = ?").run(sessionId);
      } else {
        this.writeEntry(sessionId, next);
      }
      return next;
    });
  }

  delete(sessionId: string): void {
    this.domainDb.db.prepare("DELETE FROM session_meta WHERE session_id = ?").run(sessionId);
  }

  async flush(): Promise<void> {
    this.domainDb.checkpoint();
  }

  private writeEntry(sessionId: string, entry: SessionMetaEntry): void {
    this.domainDb.db
      .prepare(
        `INSERT INTO session_meta (
          session_id,
          owner_actor_id,
          entity_uri,
          archived,
          pinned,
          unread,
          group_id,
          in_flight_turn_json,
          last_turn_failure_json,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          owner_actor_id = excluded.owner_actor_id,
          entity_uri = excluded.entity_uri,
          archived = excluded.archived,
          pinned = excluded.pinned,
          unread = excluded.unread,
          group_id = excluded.group_id,
          in_flight_turn_json = excluded.in_flight_turn_json,
          last_turn_failure_json = excluded.last_turn_failure_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        entry.ownerActorId ?? null,
        entry.entityUri ?? null,
        entry.archived ? 1 : 0,
        entry.pinned ? 1 : 0,
        entry.unread ? 1 : 0,
        entry.groupId ?? null,
        entry.inFlightTurn ? JSON.stringify(entry.inFlightTurn) : null,
        entry.lastTurnFailure ? JSON.stringify(entry.lastTurnFailure) : null,
        new Date().toISOString(),
      );
  }
}
