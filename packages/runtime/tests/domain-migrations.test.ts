import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import { MIGRATIONS } from "./fixtures/legacy-migrations.js";

function fixture(version: number) {
  const dir = mkdtempSync(join(tmpdir(), "coco-legacy-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "coco.sqlite");
  const backupDir = join(dir, "backups");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL);`);
    for (const m of MIGRATIONS.slice(0, version)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?)").run(
        m.version,
        m.name,
        "2026-12-28T00:00:00.000Z",
      );
    }
    db.exec(`
      INSERT INTO server_state VALUES ('server_epoch','3','now');
      INSERT INTO session_meta (session_id,owner_actor_id,pinned,updated_at) VALUES ('legacy-s1','local-user',1,'now');
      INSERT INTO audit_logs(audit_id,ts,actor_id,action,outcome) VALUES ('old','now','local-user','test','ok');
    `);
    if (version >= 3)
      db.exec(
        "INSERT INTO ui_action_states(session_id,action_id,action_type,status,updated_at) VALUES('legacy-s1','test','sample','unknown','now')",
      );
  } finally {
    db.close();
  }
  return { dbPath, backupDir };
}

// Compare physical indexes (including direction), defaults, constraints and cascades.
// SQLite stores old boolean defaults as 0/1 and the generated ones as false/true.
function layout(db: DatabaseSync) {
  return [
    db
      .prepare(`SELECT m.name,p.name AS col,upper(p.type) AS type,p."notnull" AS required,p.pk,
      CASE lower(p.dflt_value) WHEN 'false' THEN '0' WHEN 'true' THEN '1' ELSE p.dflt_value END AS def
      FROM sqlite_schema m,pragma_table_info(m.name) p WHERE m.type='table' ORDER BY m.name,p.cid`)
      .all(),
    db
      .prepare(`SELECT m.name,i."unique" AS unq,i.origin,x.name AS col,x."desc" AS reversed,x.seqno
      FROM sqlite_schema m,pragma_index_list(m.name) i,pragma_index_xinfo(i.name) x
      WHERE m.type='table' AND x.key=1 ORDER BY m.name,i.origin,col,x.seqno`)
      .all(),
    db
      .prepare(`SELECT m.name,f."table",f."from",f."to",f.on_delete
      FROM sqlite_schema m,pragma_foreign_key_list(m.name) f WHERE m.type='table' ORDER BY m.name,f.id`)
      .all(),
  ];
}

it.each(MIGRATIONS.map((m) => m.version))(
  "adopts v%i once, preserves rows and matches a new database",
  async (version) => {
    const options = fixture(version);
    const fresh = await openDomainDb({ dbPath: ":memory:" });
    const db = await openDomainDb(options);
    try {
      expect(db.getSchemaVersion()).toBe(fresh.getSchemaVersion());
      expect(layout(db.db)).toEqual(layout(fresh.db));
      expect(
        db.db.prepare("SELECT value FROM server_state WHERE key='server_epoch'").get()?.value,
      ).toBe("3");
      expect(
        db.db.prepare("SELECT pinned FROM session_meta WHERE session_id='legacy-s1'").get()?.pinned,
      ).toBe(1);
      expect(
        db.db.prepare("SELECT cli_name FROM audit_logs WHERE audit_id='old'").get()?.cli_name,
      ).toBeNull();
      if (version >= 3)
        expect(
          db.db.prepare("SELECT status FROM ui_action_states WHERE action_id='test'").get()?.status,
        ).toBe("unknown");
    } finally {
      db.close();
      fresh.close();
    }
    const reopened = await openDomainDb(options);
    reopened.close();
    const files = readdirSync(options.backupDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(new RegExp(`^coco-v${version}-`));
    const backup = new DatabaseSync(join(options.backupDir, files[0] ?? ""), { readOnly: true });
    try {
      expect(backup.prepare("SELECT max(version) AS v FROM schema_migrations").get()?.v).toBe(
        version,
      );
    } finally {
      backup.close();
    }
  },
);

it("rolls back the entire pending batch and resumes from the adopted prefix after repair", async () => {
  const options = fixture(1);
  const source = new DatabaseSync(options.dbPath);
  source.exec("CREATE TABLE plugin_connections(incompatible TEXT)");
  source.close();
  await expect(openDomainDb(options)).rejects.toThrow();
  const failed = new DatabaseSync(options.dbPath);
  try {
    expect(failed.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()?.n).toBe(1);
    expect(failed.prepare("SELECT 1 FROM sqlite_master WHERE name='jobs'").get()).toBeUndefined();
    expect(failed.prepare("SELECT value FROM server_state").get()?.value).toBe("3");
    failed.exec("DROP TABLE plugin_connections");
  } finally {
    failed.close();
  }
  const repaired = await openDomainDb(options);
  repaired.close();
});

it("leaves legacy records intact on backup failure or an unknown legacy version", async () => {
  const options = fixture(5);
  writeFileSync(options.backupDir, "not a directory");
  await expect(openDomainDb(options)).rejects.toThrow();
  const db = new DatabaseSync(options.dbPath);
  try {
    expect(db.prepare("SELECT count(*) AS n FROM schema_migrations").get()?.n).toBe(5);
    db.exec("UPDATE schema_migrations SET version=90 WHERE version=5");
  } finally {
    db.close();
  }
  rmSync(options.backupDir);
  await expect(openDomainDb(options)).rejects.toThrow(/旧版/);
});

it("rejects modified or newer Drizzle history instead of replaying migrations", async () => {
  const options = fixture(5);
  const db = await openDomainDb(options);
  db.db.exec("UPDATE __drizzle_migrations SET hash='invalid' WHERE id=1");
  db.close();
  await expect(openDomainDb(options)).rejects.toThrow(/迁移历史/);
});
