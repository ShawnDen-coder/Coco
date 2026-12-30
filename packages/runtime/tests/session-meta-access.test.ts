import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionAccess } from "../src/bridge/session-access.js";
import type { Principal } from "../src/domain/auth.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import type { CocoEvent } from "../src/rpc/types.js";
import { SessionMetaStore } from "../src/session-meta.js";

describe("SessionMetaStore", () => {
  const dirs: string[] = [];
  const createTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-session-meta-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("imports legacy sessions-meta.json once when the table is empty", async () => {
    const dir = createTempDir();
    writeFileSync(
      join(dir, "sessions-meta.json"),
      JSON.stringify({
        s1: { ownerActorId: "local-user", pinned: true, archived: false },
        s2: { groupId: "work", unread: true },
      }),
      "utf8",
    );

    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = new SessionMetaStore(db, dir);
      expect(store.importLegacyIfEmpty()).toBe(2);
      expect(store.importLegacyIfEmpty()).toBe(0);
      expect(store.get("s1")).toEqual({ ownerActorId: "local-user", pinned: true });
      expect(store.get("s2")).toEqual({ groupId: "work", unread: true });
    } finally {
      db.close();
    }
  });

  it("ignores corrupt legacy metadata and removes empty rows on patch clear", async () => {
    const dir = createTempDir();
    writeFileSync(join(dir, "sessions-meta.json"), "{bad json", "utf8");

    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = new SessionMetaStore(db, dir);
      expect(store.importLegacyIfEmpty()).toBe(0);

      store.set("s1", { pinned: true, groupId: "ops" });
      expect(store.entries()).toHaveLength(1);
      store.set("s1", { pinned: false, groupId: undefined });
      expect(store.entries()).toHaveLength(0);
      expect(store.get("s1")).toEqual({});

      store.set("s2", { unread: true });
      store.delete("s2");
      expect(store.entries()).toHaveLength(0);
      await expect(store.flush()).resolves.toBeUndefined();
    } finally {
      db.close();
    }
  });
});

describe("SessionAccess", () => {
  it("enforces owner access and preserves deletion visibility for buffered events only", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const meta = new SessionMetaStore(db);
      meta.set("owned-by-alice", { ownerActorId: "alice" });
      const access = new SessionAccess(meta);

      const admin: Principal = {
        kind: "user",
        actorId: "admin-1",
        displayName: "Admin",
        roles: ["admin"],
        scopes: ["*"],
        authMode: "local",
      };
      const alice: Principal = {
        kind: "user",
        actorId: "alice",
        displayName: "Alice",
        roles: ["operator"],
        scopes: [],
        authMode: "local",
      };
      const bob: Principal = {
        kind: "user",
        actorId: "bob",
        displayName: "Bob",
        roles: ["operator"],
        scopes: [],
        authMode: "local",
      };

      expect(access.canRead("owned-by-alice", admin)).toBe(true);
      expect(access.canRead("owned-by-alice", alice)).toBe(true);
      expect(access.canRead("owned-by-alice", bob)).toBe(false);
      expect(() => access.assert("owned-by-alice", bob)).toThrow(/access/i);

      const deletedEvent: CocoEvent = {
        seq: 42,
        ts: new Date().toISOString(),
        type: "session_deleted",
        sessionId: "owned-by-alice",
      };
      access.rememberDeletion(deletedEvent);
      meta.delete("owned-by-alice");

      expect(access.canRead("owned-by-alice", alice, deletedEvent)).toBe(true);
      expect(access.canRead("owned-by-alice", bob, deletedEvent)).toBe(false);
      expect(access.canRead("owned-by-alice", alice)).toBe(false);
    } finally {
      db.close();
    }
  });
});
