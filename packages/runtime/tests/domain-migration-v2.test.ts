import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from "../src/domain/storage/migrations.js";

describe("SQLite Migration v1 -> v2 upgrade with automatic pre-migration backup", () => {
  it("backs up existing v1 DB before applying v2 and preserves v1 rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-mig-v2-"));
    const dbPath = join(dir, "coco.sqlite");
    const backupDir = join(dir, "backups");
    try {
      // Seed a realistic v1 database manually using Migration 1 SQL.
      const seed = new DatabaseSync(dbPath);
      seed.exec("PRAGMA journal_mode = WAL");
      seed.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      const m1 = MIGRATIONS[0];
      if (!m1) throw new Error("Missing migration v1");
      seed.exec(m1.sql);
      seed
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(1, m1.name, "2026-12-28T00:00:00.000Z");
      seed
        .prepare(
          "INSERT INTO server_state (key, value, updated_at) VALUES ('server_epoch', '3', '2026-12-28T00:00:00.000Z')",
        )
        .run();
      seed
        .prepare(
          "INSERT INTO session_meta (session_id, owner_actor_id, updated_at) VALUES ('legacy-s1', 'alice', '2026-12-28T00:00:00.000Z')",
        )
        .run();
      seed.close();

      // Upgrade via openDomainDb -> must produce backup and advance to v2!
      const upgraded = await openDomainDb({ dbPath, backupDir });
      expect(upgraded.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
      expect(upgraded.getSchemaVersion()).toBeGreaterThanOrEqual(2);

      // Verify v1 rows survived upgrade.
      const epoch = upgraded.db
        .prepare("SELECT value FROM server_state WHERE key = 'server_epoch'")
        .get() as { value: string };
      expect(epoch.value).toBe("3");
      const meta = upgraded.db
        .prepare("SELECT owner_actor_id FROM session_meta WHERE session_id = 'legacy-s1'")
        .get() as { owner_actor_id: string };
      expect(meta.owner_actor_id).toBe("alice");

      // Verify automatic pre-migration backup exists and holds the v1 snapshot.
      expect(existsSync(backupDir)).toBe(true);
      const backups = readdirSync(backupDir).filter((f) => f.startsWith("coco-v1-"));
      expect(backups.length).toBe(1);
      const bakReader = new DatabaseSync(join(backupDir, backups[0] as string), { readOnly: true });
      const bakVer = bakReader.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as {
        v: number;
      };
      expect(bakVer.v).toBe(1);
      bakReader.close();

      upgraded.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
