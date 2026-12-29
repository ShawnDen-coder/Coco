import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./migrations.js";

const DEFAULT_BUSY_TIMEOUT_MS = 5000;
const SERVER_EPOCH_KEY = "server_epoch";

export interface DomainDbOptions {
  dbPath: string;
  backupDir?: string;
  busyTimeoutMs?: number;
}

export interface DomainDb {
  readonly dbPath: string;
  readonly db: DatabaseSync;
  runTransaction<T>(fn: () => T): T;
  getSchemaVersion(): number;
  checkpoint(): void;
  close(): void;
}

function readCurrentSchemaVersion(db: DatabaseSync): number {
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get() as { name?: string } | undefined;
  if (!tableRow?.name) return 0;
  const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as
    | { version?: number | null }
    | undefined;
  return Number(row?.version ?? 0);
}

function runImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Preserve the original failure.
    }
    throw err;
  }
}

/**
 * Opens the SQLite (WAL) database for Coco's L2 domain kernel, creates a pre-migration
 * backup when upgrading an existing database, and applies pending schema migrations.
 *
 * `runTransaction` is intentionally synchronous so callers cannot `await` external
 * HTTP requests or CLI subprocesses while holding a SQLite write lock.
 */
export async function openDomainDb(options: DomainDbOptions): Promise<DomainDb> {
  const isMemory = options.dbPath === ":memory:";
  const hadExistingFile = !isMemory && existsSync(options.dbPath);
  if (!isMemory) {
    mkdirSync(dirname(options.dbPath), { recursive: true });
  }

  const busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  const db = new DatabaseSync(options.dbPath, {
    timeout: busyTimeoutMs,
    enableForeignKeyConstraints: true,
  });

  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL");
  }
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))}`);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA synchronous = NORMAL");

  const currentVersion = readCurrentSchemaVersion(db);
  const pending = MIGRATIONS.filter((migration) => migration.version > currentVersion);

  if (hadExistingFile && currentVersion > 0 && pending.length > 0) {
    const backupDir = options.backupDir ?? join(dirname(options.dbPath), "backups");
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
    const backupPath = join(backupDir, `coco-v${currentVersion}-${stamp}.sqlite`);
    await backup(db, backupPath);
  }

  if (pending.length > 0) {
    runImmediateTransaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      const insertMigration = db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      );
      for (const migration of pending) {
        db.exec(migration.sql);
        insertMigration.run(migration.version, migration.name, new Date().toISOString());
      }
    });
  }

  let closed = false;

  const checkpoint = () => {
    if (closed || isMemory) return;
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // Checkpoint may be skipped transiently if another reader holds a snapshot.
    }
  };

  return {
    dbPath: options.dbPath,
    db,
    runTransaction: <T>(fn: () => T): T => runImmediateTransaction(db, fn),
    getSchemaVersion: () => readCurrentSchemaVersion(db),
    checkpoint,
    close: () => {
      if (closed) return;
      checkpoint();
      closed = true;
      db.close();
    },
  };
}

/**
 * Atomically increments and returns `server_state.server_epoch` on every server start
 * so reconnecting clients reliably detect restarts even when in-memory EventStream.seq resets.
 */
export function nextServerEpoch(domainDb: DomainDb): number {
  return domainDb.runTransaction(() => {
    const row = domainDb.db
      .prepare("SELECT value FROM server_state WHERE key = ?")
      .get(SERVER_EPOCH_KEY) as { value?: string } | undefined;
    const prev = row?.value ? Number.parseInt(row.value, 10) : 0;
    const next = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
    domainDb.db
      .prepare(
        `INSERT INTO server_state (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(SERVER_EPOCH_KEY, String(next), new Date().toISOString());
    return next;
  });
}
