export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Portable, versioned SQL migrations for the L2 domain kernel database.
 * Keep column types standard (TEXT / INTEGER) so a future Postgres port shares the same contract.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "slice1_kernel_foundation",
    sql: `
      CREATE TABLE IF NOT EXISTS server_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_meta (
        session_id TEXT PRIMARY KEY,
        owner_actor_id TEXT,
        entity_uri TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        group_id TEXT,
        in_flight_turn_json TEXT,
        last_turn_failure_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        ts TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        owner_actor_id TEXT,
        grant_id TEXT,
        action TEXT NOT NULL,
        target_uri TEXT,
        outcome TEXT NOT NULL,
        detail_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (ts DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_id, ts DESC);
      CREATE INDEX IF NOT EXISTS idx_session_meta_entity ON session_meta (entity_uri);
    `,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
