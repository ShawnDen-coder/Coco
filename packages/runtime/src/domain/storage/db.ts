import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { eq, max } from "drizzle-orm";
import { drizzle, type NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { DEFAULT_BUSY_TIMEOUT_MS } from "../../constants.js";
import { nowIso } from "../../utils.js";
import { MIGRATIONS } from "./migrations.js";
import { schemaMigrations, serverState } from "./schema.js";

const SERVER_EPOCH_KEY = "server_epoch";

export type DomainOrm = NodeSQLiteDatabase & { $client: DatabaseSync };

export interface DomainDbOptions {
  dbPath: string;
  backupDir?: string;
  busyTimeoutMs?: number;
}

export interface DomainDb {
  readonly dbPath: string;
  readonly db: DatabaseSync;
  readonly orm: DomainOrm;
  runTransaction<T>(fn: () => T): T;
  getSchemaVersion(): number;
  checkpoint(): void;
  close(): void;
}

function readCurrentSchemaVersion(db: DatabaseSync, orm: DomainOrm): number {
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get() as { name?: string } | undefined;
  if (!tableRow?.name) return 0;
  const row = orm
    .select({ version: max(schemaMigrations.version) })
    .from(schemaMigrations)
    .get();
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
 * Opens the SQLite (WAL) database for Coco's L2 domain kernel wrapped in Drizzle ORM,
 * creates a pre-migration backup when upgrading an existing database, and applies
 * pending schema migrations.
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

  try {
    if (!isMemory) {
      db.exec("PRAGMA journal_mode = WAL");
    }
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))}`);
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA synchronous = NORMAL");

    const orm: DomainOrm = drizzle({ client: db });

    const currentVersion = readCurrentSchemaVersion(db, orm);
    const pending = MIGRATIONS.filter((migration) => migration.version > currentVersion);

    if (hadExistingFile && currentVersion > 0 && pending.length > 0) {
      const backupDir = options.backupDir ?? join(dirname(options.dbPath), "backups");
      mkdirSync(backupDir, { recursive: true });
      const stamp = nowIso().replaceAll(":", "-").replaceAll(".", "-");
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
        for (const migration of pending) {
          db.exec(migration.sql);
          orm
            .insert(schemaMigrations)
            .values({
              version: migration.version,
              name: migration.name,
              appliedAt: nowIso(),
            })
            .run();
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
      orm,
      runTransaction: <T>(fn: () => T): T => runImmediateTransaction(db, fn),
      getSchemaVersion: () => readCurrentSchemaVersion(db, orm),
      checkpoint,
      close: () => {
        if (closed) return;
        checkpoint();
        closed = true;
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Atomically increments and returns `server_state.server_epoch` on every runtime start
 * so reconnecting clients reliably detect restarts even when in-memory EventStream.seq resets.
 */
export function nextServerEpoch(domainDb: DomainDb): number {
  return domainDb.runTransaction(() => {
    const row = domainDb.orm
      .select({ value: serverState.value })
      .from(serverState)
      .where(eq(serverState.key, SERVER_EPOCH_KEY))
      .get();
    const prev = row?.value ? Number.parseInt(row.value, 10) : 0;
    const next = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
    const updatedAt = nowIso();
    domainDb.orm
      .insert(serverState)
      .values({ key: SERVER_EPOCH_KEY, value: String(next), updatedAt })
      .onConflictDoUpdate({
        target: serverState.key,
        set: { value: String(next), updatedAt },
      })
      .run();
    return next;
  });
}
