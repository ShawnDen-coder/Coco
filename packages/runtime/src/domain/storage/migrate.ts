import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup, type DatabaseSync } from "node:sqlite";
import { type MigrationMeta, readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { nowIso } from "../../utils.js";
import type { DomainDbOptions, DomainOrm } from "./connection.js";

// Frozen compatibility map, not a migration registry. New changes belong only in drizzle/.
const legacy = [
  ["slice1_kernel_foundation", "20270101100749_kernel_foundation"],
  ["slice2a_entity_datasets_scheduler", "20270101100807_entities_datasets_scheduler"],
  [
    "slice3_4_approvals_changesets_extensions_snapshots",
    "20270101100808_operations_and_extensions",
  ],
  ["slice4_openui_safe_mutations", "20270101100810_openui_actions"],
  ["slice5_cli_audit_correlation", "20270101100811_audit_correlation"],
  ["local_plugin_connections", "20270101100812_plugin_connections"],
] as const;

const config = { migrationsFolder: join(import.meta.dirname, "../../../drizzle") };

function hasTable(db: DatabaseSync, name: string) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

export function isCocoDatabase(db: DatabaseSync) {
  return (
    hasTable(db, "server_state") &&
    hasTable(db, "session_meta") &&
    (hasTable(db, "schema_migrations") || hasTable(db, "__drizzle_migrations"))
  );
}

// Only translate the pre-Kit journal. Drizzle alone executes the actual schema changes.
function adoptLegacyJournal(db: DatabaseSync, files: MigrationMeta[]) {
  const rows = db
    .prepare("SELECT version,name,applied_at FROM schema_migrations ORDER BY version")
    .all();
  if (!rows.length || rows.some((row, i) => row.version !== i + 1 || row.name !== legacy[i]?.[0]))
    throw Error("无法识别旧版 Coco 迁移记录，请检查备份或升级应用。");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE __drizzle_migrations (
      id INTEGER PRIMARY KEY, hash text NOT NULL, created_at numeric, name text, applied_at TEXT
    )`);
    const record = db.prepare(
      "INSERT INTO __drizzle_migrations(hash,created_at,name,applied_at) VALUES(?,?,?,?)",
    );
    for (const [i, row] of rows.entries()) {
      const file = files[i];
      if (!file?.name || typeof row.applied_at !== "string") throw Error("迁移记录无效");
      record.run(file.hash, file.folderMillis, file.name, row.applied_at);
    }
    db.exec("DROP TABLE schema_migrations; COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function migrateDomainDb(orm: DomainOrm, options: DomainDbOptions) {
  const db = orm.$client;
  const files = readMigrationFiles(config);
  if (legacy.some(([, name], i) => files[i]?.name !== name))
    throw Error("Coco 迁移文件缺失或顺序错误。");
  const old = hasTable(db, "schema_migrations");
  const tracked = hasTable(db, "__drizzle_migrations");
  const applied = tracked
    ? db.prepare("SELECT name,hash FROM __drizzle_migrations ORDER BY id").all()
    : [];
  if (
    (old && tracked) ||
    applied.some((row, i) => files[i]?.name !== row.name || files[i]?.hash !== row.hash)
  )
    throw Error("数据库迁移历史与此版本不匹配，请检查备份或升级 Coco。");
  const populated = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='__drizzle_migrations' LIMIT 1",
    )
    .get();
  if (populated && !isCocoDatabase(db)) throw Error("无法识别 Coco 数据库。");
  if (options.dbPath !== ":memory:" && (old || (applied.length && applied.length < files.length))) {
    const version = old
      ? db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()?.version
      : applied.length;
    const dir = options.backupDir ?? join(dirname(options.dbPath), "backups");
    mkdirSync(dir, { recursive: true });
    const stamp = nowIso().replaceAll(":", "-").replaceAll(".", "-");
    await backup(db, join(dir, `coco-v${Number(version)}-${stamp}.sqlite`));
  }
  if (old) adoptLegacyJournal(db, files);
  migrate(orm, config);
  return files.length;
}
