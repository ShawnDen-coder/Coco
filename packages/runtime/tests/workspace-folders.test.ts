import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import { workspaceFolders } from "../src/domain/storage/schema/index.js";
import { SessionMetaStore } from "../src/session-meta.js";
import { WorkspaceFolderStore } from "../src/workspace-folders.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("WorkspaceFolderStore", () => {
  it("binds folders to real directories, rejects duplicates/invalid paths, and purges legacy virtual rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-folders-"));
    dirs.push(dir);
    const repoA = join(dir, "repo-a");
    const repoB = join(dir, "repo-b");
    mkdirSync(repoA);
    mkdirSync(repoB);

    const db = await openDomainDb({ dbPath: join(dir, "state.sqlite") });
    try {
      const folders = new WorkspaceFolderStore(db);
      const meta = new SessionMetaStore(db);

      // Seed a legacy virtual folder row (no path).
      db.orm
        .insert(workspaceFolders)
        .values({
          folderId: "fld_legacy",
          name: "旧虚拟组",
          path: null,
          sortOrder: 0,
          collapsed: false,
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-01T00:00:00.000Z",
        })
        .run();
      meta.set("sess-legacy", { groupId: "fld_legacy" });

      expect(folders.list()).toEqual([]);
      const purged = folders.purgeVirtualFolders();
      expect(purged).toEqual(["fld_legacy"]);
      expect(meta.clearGroup("fld_legacy")).toEqual(["sess-legacy"]);
      expect(meta.get("sess-legacy").groupId).toBeUndefined();

      const first = folders.create(repoA, "  周报项目  ");
      const second = folders.create(repoB);
      expect(first.name).toBe("周报项目");
      expect(first.path).toBe(resolve(repoA));
      expect(second.name).toBe("repo-b");
      expect(second.path).toBe(resolve(repoB));
      expect(folders.list().map((f) => f.name)).toEqual(["周报项目", "repo-b"]);

      expect(() => folders.create(repoA)).toThrow(/已添加/);
      expect(() => folders.create(join(dir, "missing"))).toThrow(/不存在或不是文件夹/);

      const renamed = folders.rename(first.folderId, "每周周报");
      expect(renamed.name).toBe("每周周报");
      expect(renamed.path).toBe(resolve(repoA));

      const collapsed = folders.setCollapsed(first.folderId, true);
      expect(collapsed.collapsed).toBe(true);

      meta.set("sess-1", { groupId: first.folderId });
      meta.set("sess-2", { groupId: second.folderId });

      const cleared = meta.clearGroup(first.folderId);
      expect(cleared).toEqual(["sess-1"]);
      expect(meta.get("sess-1").groupId).toBeUndefined();
      expect(meta.get("sess-2").groupId).toBe(second.folderId);

      expect(folders.delete(first.folderId)).toBe(true);
      expect(folders.delete("missing")).toBe(false);
      expect(folders.list().map((f) => f.folderId)).toEqual([second.folderId]);
    } finally {
      db.close();
    }
  });
});
