import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import { SessionMetaStore } from "../src/session-meta.js";
import { WorkspaceFolderStore } from "../src/workspace-folders.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("WorkspaceFolderStore", () => {
  it("supports create, list, rename, collapse, delete, and clears session groupId safely", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-folders-"));
    dirs.push(dir);
    const db = await openDomainDb({ dbPath: join(dir, "state.sqlite") });
    try {
      const folders = new WorkspaceFolderStore(db);
      const meta = new SessionMetaStore(db);

      const first = folders.create("  周报  ");
      const second = folders.create("装修资料");
      expect(first.name).toBe("周报");
      expect(folders.list().map((f) => f.name)).toEqual(["周报", "装修资料"]);

      const renamed = folders.rename(first.folderId, "每周周报");
      expect(renamed.name).toBe("每周周报");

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
