import { existsSync, lstatSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { resolveDesktopOwner } from "./domain/desktop-owner.js";
import { openDomainDb } from "./domain/storage/db.js";
import { isCocoDatabase } from "./domain/storage/migrate.js";
import { pluginConnections } from "./domain/storage/schema/index.js";

// Import only from a stopped, trusted personal backup. The source is never opened
// by SQLite: validation, WAL recovery and schema migration all run on the copy.
const entries = [
  "coco.sqlite",
  "coco.sqlite-wal",
  "brain",
  "AGENTS.md",
  "agent",
  "workspaces",
  "plugins",
  "plugins.lock.json",
  "plugin-state",
  "ui-prefs.json",
  "snapshots",
  // Historical SQLite backups can contain device-bound plugin credentials.
];

function assertDatabaseIntegrity(db: DatabaseSync) {
  if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
    throw new Error("备份数据库校验失败。");
  }
}

function validateBackupDatabase(dbPath: string) {
  let db: DatabaseSync | undefined;
  let recognized: boolean;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    recognized = isCocoDatabase(db);
    if (recognized) assertDatabaseIntegrity(db);
  } catch (cause) {
    throw new Error("备份数据库校验失败，请确认文件完整且可读。", { cause });
  } finally {
    db?.close();
  }
  if (!recognized) throw new Error("无法识别 Coco 数据库。");
}

export async function importPersonalProfile(sourceDir: string, dataDir: string) {
  if (existsSync(dataDir)) throw new Error("目标数据目录已存在，不能覆盖或合并。");
  const source = await realpath(sourceDir);
  if (!existsSync(join(source, "coco.sqlite")))
    throw new Error("请选择包含 coco.sqlite 的个人备份目录。");
  function requireStopped() {
    if (existsSync(join(source, ".coco.lock")))
      throw new Error("原应用可能正在运行，请退出后使用关闭状态下的备份。");
  }
  requireStopped();
  const parent = dirname(dataDir);
  if (isInsideRoot(source, dataDir)) throw new Error("目标目录不能在备份内部。");
  await mkdir(parent, { recursive: true });
  if (isInsideRoot(source, await realpath(parent))) throw new Error("目标目录不能在备份内部。");
  const stage = await mkdtemp(join(parent, ".coco-import-"));
  try {
    for (const entry of entries) {
      const from = join(source, entry);
      // A dangling link is present and must reach the same filter as nested links.
      if (!lstatSync(from, { throwIfNoEntry: false })) continue;
      await cp(from, join(stage, entry), {
        recursive: true,
        force: false,
        errorOnExist: true,
        async filter(path) {
          const entryPath = relative(source, path).split(sep).join("/").toLowerCase();
          if (entryPath === "agent/auth.json" || entryPath === "brain/.pi/auth.json") return false;
          if (/^plugin-state\/[^/]+\/tools(?:\/|$)/.test(entryPath)) return false;
          const stat = await lstat(path);
          if (!stat.isFile() && !stat.isDirectory())
            throw new Error("备份中包含链接或特殊文件，无法安全导入。");
          return true;
        },
      });
    }
    requireStopped();
    const dbPath = join(stage, "coco.sqlite");
    validateBackupDatabase(dbPath);
    const db = await openDomainDb({ dbPath });
    try {
      // Check the migrated copy before publishing it, not just the source snapshot.
      assertDatabaseIntegrity(db.db);
      resolveDesktopOwner(db);
      // Import into a different profile, not an in-place upgrade.
      db.db.exec("PRAGMA secure_delete=ON");
      db.orm.delete(pluginConnections).run();
    } finally {
      db.close();
    }
    if (existsSync(dataDir)) throw new Error("目标数据目录已存在，不能覆盖或合并。");
    // Never publish a pre-upgrade copy of an imported database with credentials.
    await rm(join(stage, "backups"), { recursive: true, force: true });
    await rename(stage, dataDir);
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
