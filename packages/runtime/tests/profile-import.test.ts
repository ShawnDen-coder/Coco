import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { assertInboxAttachment, importAttachment } from "../src/attachments.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { importPersonalProfile } from "../src/profile-import.js";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
async function profile(owner = "local-token-user") {
  const root = mkdtempSync(join(tmpdir(), "coco-import-"));
  roots.push(root);
  const source = join(root, "legacy");
  const target = join(root, "data");
  const db = await openDomainDb({ dbPath: join(source, "coco.sqlite") });
  try {
    db.db
      .prepare("INSERT INTO session_meta(session_id,owner_actor_id,updated_at) VALUES(?,?,?)")
      .run("example", owner, "now");
  } finally {
    db.close();
  }
  mkdirSync(join(source, "brain"));
  writeFileSync(join(source, "brain", "MEMORY.md"), "memory");
  return { source, target, root };
}
it("imports a closed personal backup once without modifying the source or copying credentials", async () => {
  const { source, target } = await profile();
  const before = new DatabaseSync(join(source, "coco.sqlite"));
  before.exec("INSERT INTO plugin_connections VALUES('example','{}','encrypted-fixture-marker')");
  before.close();
  mkdirSync(join(source, "backups"));
  copyFileSync(join(source, "coco.sqlite"), join(source, "backups", "old.sqlite"));
  const original = readFileSync(join(source, "coco.sqlite"));
  mkdirSync(join(source, "secrets"));
  writeFileSync(join(source, "secrets", "auth.json"), "private");
  mkdirSync(join(source, "agent", "sessions"), { recursive: true });
  writeFileSync(join(source, "agent", "auth.json"), "private");
  mkdirSync(join(source, "brain", ".pi"));
  writeFileSync(join(source, "brain", ".pi", "AUTH.JSON"), "private");
  writeFileSync(join(source, "agent", "sessions", "history.jsonl"), "history");
  writeFileSync(join(source, "AGENTS.md"), "personal instructions");
  await importPersonalProfile(source, target);
  expect(readFileSync(join(target, "brain", "MEMORY.md"), "utf8")).toBe("memory");
  expect(existsSync(join(target, "secrets"))).toBe(false);
  expect(existsSync(join(target, "backups", "old.sqlite"))).toBe(false);
  expect(readFileSync(join(target, "coco.sqlite")).includes("encrypted-fixture-marker")).toBe(
    false,
  );
  expect(existsSync(join(target, "agent", "auth.json"))).toBe(false);
  expect(existsSync(join(target, "brain", ".pi", "AUTH.JSON"))).toBe(false);
  expect(readFileSync(join(target, "agent", "sessions", "history.jsonl"), "utf8")).toBe("history");
  expect(readFileSync(join(target, "AGENTS.md"), "utf8")).toBe("personal instructions");
  expect(readFileSync(join(source, "coco.sqlite"))).toEqual(original);
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/存在/);
});
it("rejects a dangling top-level link instead of silently dropping the backup entry", async () => {
  const { source, target, root } = await profile();
  symlinkSync(join(root, "missing"), join(source, "workspaces"), "junction");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/链接/);
  expect(existsSync(target)).toBe(false);
});

it("recovers a committed WAL-only change from a backup without an SHM file", async () => {
  const { source, target, root } = await profile();
  const backup = join(root, "backup");
  mkdirSync(backup);
  const db = new DatabaseSync(join(source, "coco.sqlite"));
  try {
    db.exec("PRAGMA wal_autocheckpoint=0; UPDATE session_meta SET updated_at='wal-only'");
    for (const file of ["coco.sqlite", "coco.sqlite-wal"]) {
      copyFileSync(join(source, file), join(backup, file));
    }
  } finally {
    db.close();
  }

  await importPersonalProfile(backup, target);
  const imported = new DatabaseSync(join(target, "coco.sqlite"), { readOnly: true });
  try {
    expect(imported.prepare("SELECT updated_at FROM session_meta").get()?.updated_at).toBe(
      "wal-only",
    );
  } finally {
    imported.close();
  }
  expect(existsSync(join(backup, "coco.sqlite-shm"))).toBe(false);
});

it("never publishes a team directory or follows links from an imported tree", async () => {
  const { source, target, root } = await profile("other-owner");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/团队/);
  expect(existsSync(target)).toBe(false);
  symlinkSync(root, join(source, "brain", "link"), "junction");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/链接/);
  expect(existsSync(target)).toBe(false);
});
it("distinguishes unrelated SQLite databases from damaged backups", async () => {
  const { source, target } = await profile();
  const db = new DatabaseSync(join(source, "coco.sqlite"));
  try {
    db.exec("DROP TABLE __drizzle_migrations");
  } finally {
    db.close();
  }
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/无法识别 Coco 数据库/);
  expect(existsSync(target)).toBe(false);
});

it("refuses active, nested, and corrupt profiles", async () => {
  const { source, target } = await profile();
  await expect(importPersonalProfile(source, join(source, "new"))).rejects.toThrow(/内部/);
  writeFileSync(join(source, ".coco.lock"), "active");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/运行/);
  rmSync(join(source, ".coco.lock"));
  writeFileSync(join(source, "coco.sqlite"), "bad");
  await expect(openDomainDb({ dbPath: join(source, "coco.sqlite") })).rejects.toThrow();
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/备份数据库校验失败/);
  expect(existsSync(target)).toBe(false);
});
it("imports ui-prefs.json and excludes top-level tools/ and plugin-state/*/tools/", async () => {
  const { source, target } = await profile();
  writeFileSync(join(source, "ui-prefs.json"), JSON.stringify({ version: 1, theme: "dark" }));
  mkdirSync(join(source, "tools", "bin"), { recursive: true });
  writeFileSync(join(source, "tools", "bin", "global-cli"), "skip");
  mkdirSync(join(source, "plugin-state", "studio.shotgrid", "tools", "shotgrid-cli"), {
    recursive: true,
  });
  writeFileSync(
    join(source, "plugin-state", "studio.shotgrid", "tools", "shotgrid-cli", "main.js"),
    "skip",
  );
  writeFileSync(join(source, "plugin-state", "studio.shotgrid", "state.json"), '{"ok":true}');

  await importPersonalProfile(source, target);

  expect(JSON.parse(readFileSync(join(target, "ui-prefs.json"), "utf8"))).toEqual({
    version: 1,
    theme: "dark",
  });
  expect(existsSync(join(target, "tools"))).toBe(false);
  expect(existsSync(join(target, "plugin-state", "studio.shotgrid", "tools"))).toBe(false);
  expect(readFileSync(join(target, "plugin-state", "studio.shotgrid", "state.json"), "utf8")).toBe(
    '{"ok":true}',
  );
});

it("refuses forged references and redirected inboxes", async () => {
  const { source, target, root } = await profile();
  const ref = await importAttachment(source, new File(["hi"], "a.txt"));
  expect(() => assertInboxAttachment(source, ref)).not.toThrow();
  expect(() =>
    assertInboxAttachment(source, { ...ref, path: join(source, "coco.sqlite") }),
  ).toThrow();
  expect(() => assertInboxAttachment(source, { ...ref, attachmentId: "../a" })).toThrow();
  symlinkSync(root, target, "junction");
  await expect(importAttachment(target, new File(["hi"], "a.txt"))).rejects.toThrow(/链接/);
});
