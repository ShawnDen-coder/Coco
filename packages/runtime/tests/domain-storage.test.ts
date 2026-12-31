import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nextServerEpoch, openDomainDb } from "../src/domain/storage/db.js";
import { acquireInstanceLock } from "../src/domain/storage/lock.js";
import { SessionMetaStore } from "../src/session-meta.js";

describe("acquireInstanceLock", () => {
  it("blocks a second active instance and allows reacquire after release", () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-lock-"));
    try {
      const lock1 = acquireInstanceLock(dir);
      expect(existsSync(lock1.lockPath)).toBe(true);
      expect(() => acquireInstanceLock(dir)).toThrow(/already running/i);

      lock1.release();
      expect(existsSync(lock1.lockPath)).toBe(false);

      const lock2 = acquireInstanceLock(dir);
      expect(lock2.token).not.toBe(lock1.token);
      // Releasing lock1 again must not delete lock2's lock file.
      lock1.release();
      expect(existsSync(lock2.lockPath)).toBe(true);
      lock2.release();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reclaims a stale lock file left by a dead process on the same host", async () => {
    const { hostname } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "coco-lock-stale-"));
    try {
      writeFileSync(
        join(dir, ".coco.lock"),
        JSON.stringify({
          token: "dead-token",
          pid: 999_999_99,
          hostname: hostname(),
          startedAt: "2026-01-01T00:00:00.000Z",
        }),
        "utf8",
      );
      const lock = acquireInstanceLock(dir);
      const stored = JSON.parse(readFileSync(lock.lockPath, "utf8")) as { token: string };
      expect(stored.token).toBe(lock.token);
      lock.release();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("openDomainDb & SessionMetaStore", () => {
  it("enables WAL, increments server_epoch across reopens, and rolls back failed transactions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-db-"));
    const dbPath = join(dir, "coco.sqlite");
    try {
      const db1 = await openDomainDb({ dbPath, backupDir: join(dir, "backups") });
      const mode = db1.db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(mode.journal_mode.toLowerCase()).toBe("wal");
      expect(db1.getSchemaVersion()).toBeGreaterThanOrEqual(1);
      expect(nextServerEpoch(db1)).toBe(1);

      expect(() =>
        db1.runTransaction(() => {
          db1.db
            .prepare("INSERT INTO server_state (key, value, updated_at) VALUES (?, ?, ?)")
            .run("temp_key", "should_rollback", new Date().toISOString());
          throw new Error("boom");
        }),
      ).toThrow("boom");

      const rolledBack = db1.db
        .prepare("SELECT value FROM server_state WHERE key = ?")
        .get("temp_key");
      expect(rolledBack).toBeUndefined();

      const meta = new SessionMetaStore(db1);
      meta.set("sess-1", { pinned: true, ownerActorId: "alice", entityUri: "sg:101:Task/1" });
      db1.close();

      const db2 = await openDomainDb({ dbPath, backupDir: join(dir, "backups") });
      expect(nextServerEpoch(db2)).toBe(2);
      const meta2 = new SessionMetaStore(db2);
      expect(meta2.get("sess-1")).toMatchObject({
        pinned: true,
        ownerActorId: "alice",
        entityUri: "sg:101:Task/1",
      });
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("imports legacy sessions-meta.json non-destructively when session_meta is empty", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-legacy-meta-"));
    const sessionsDir = join(dir, "sessions");
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, "sessions-meta.json"),
      JSON.stringify({
        "old-s1": { archived: true, unread: true },
      }),
      "utf8",
    );

    try {
      const db = await openDomainDb({ dbPath: join(dir, "coco.sqlite") });
      const meta = new SessionMetaStore(db, sessionsDir);
      expect(meta.importLegacyIfEmpty()).toBe(1);
      expect(meta.get("old-s1")).toEqual({ archived: true, unread: true });
      // Importing a second time is a no-op once rows exist.
      expect(meta.importLegacyIfEmpty()).toBe(0);
      expect(existsSync(join(sessionsDir, "sessions-meta.json"))).toBe(true);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
