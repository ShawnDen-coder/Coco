import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import {
  exportVaultSnapshot,
  inspectVaultStatus,
  readVaultUiPrefs,
  writeVaultUiPrefs,
} from "../src/vault.js";
import { WorkspaceFolderStore } from "../src/workspace-folders.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Coco Vault utilities", () => {
  it("persists and reloads ui-prefs.json atomically", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-vault-prefs-"));
    dirs.push(dir);
    expect(await readVaultUiPrefs(dir)).toBeNull();
    await writeVaultUiPrefs(dir, {
      version: 1,
      theme: "dark",
      appPrefs: { fontSize: "default", fullWidth: true },
      sidebarPrefs: { collapsed: false, width: 260 },
    });
    expect(await readVaultUiPrefs(dir)).toEqual({
      version: 1,
      theme: "dark",
      appPrefs: { fontSize: "default", fullWidth: true },
      sidebarPrefs: { collapsed: false, width: 260 },
    });
  });

  it("ignores malformed, unknown-key, or oversized ui-prefs.json and rejects invalid writes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-vault-prefs-bad-"));
    dirs.push(dir);
    const prefsPath = join(dir, "ui-prefs.json");

    writeFileSync(prefsPath, "{not-json", "utf8");
    expect(await readVaultUiPrefs(dir)).toBeNull();

    writeFileSync(prefsPath, JSON.stringify({ version: 1, extra: "nope" }), "utf8");
    expect(await readVaultUiPrefs(dir)).toBeNull();

    writeFileSync(prefsPath, "x".repeat(33 * 1024), "utf8");
    expect(await readVaultUiPrefs(dir)).toBeNull();

    await expect(
      writeVaultUiPrefs(dir, {
        version: 1,
        appPrefs: { blob: "y".repeat(33 * 1024) },
      }),
    ).rejects.toThrow(/过大/);
    expect(existsSync(`${prefsPath}.tmp`)).toBe(false);

    await expect(writeVaultUiPrefs(dir, { version: 2 as 1, theme: "dark" })).rejects.toThrow(
      /格式无效/,
    );
  });

  it("reports missing managed CLI dependencies until their entry script exists", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-vault-cli-"));
    dirs.push(dir);
    const pluginStateRootDir = join(dir, "plugin-state");
    const dep = {
      id: "shotgrid-cli",
      package: "shotgrid-cli",
      bin: "shotgrid",
      entryScript: "dist/main.js",
    };
    const fakeHost = {
      listActivated: () => [{ name: "studio.shotgrid", title: "ShotGrid" }],
      getManifest: () => ({ cliDependencies: [dep] }),
    } as never;

    const before = await inspectVaultStatus({
      dataDir: dir,
      secretsDir: join(dir, "secrets"),
      pluginStateRootDir,
      pluginHost: fakeHost,
    });
    expect(before.missingCliDeps).toEqual([
      {
        pluginName: "studio.shotgrid",
        pluginTitle: "ShotGrid",
        dependencyId: "shotgrid-cli",
        packageName: "shotgrid-cli",
        installed: false,
      },
    ]);

    const entry = join(
      pluginStateRootDir,
      "studio.shotgrid",
      "tools",
      "shotgrid-cli",
      "node_modules",
      "shotgrid-cli",
      "dist",
      "main.js",
    );
    mkdirSync(join(entry, ".."), { recursive: true });
    writeFileSync(entry, "// installed", "utf8");

    const after = await inspectVaultStatus({
      dataDir: dir,
      secretsDir: join(dir, "secrets"),
      pluginStateRootDir,
      pluginHost: fakeHost,
    });
    expect(after.missingCliDeps).toEqual([]);
  });

  it("reports missing workspace folders and secrets presence in inspectVaultStatus", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-vault-status-"));
    dirs.push(dir);
    const liveRepo = join(dir, "live-repo");
    const removedRepo = join(dir, "removed-repo");
    mkdirSync(liveRepo);
    mkdirSync(removedRepo);
    mkdirSync(join(dir, "secrets"), { recursive: true });
    writeFileSync(join(dir, "secrets", "deepseek.enc"), "ciphertext", "utf8");

    const db = await openDomainDb({ dbPath: join(dir, "coco.sqlite") });
    try {
      const folders = new WorkspaceFolderStore(db);
      folders.create(liveRepo, "Live");
      const gone = folders.create(removedRepo, "Gone");
      rmSync(removedRepo, { recursive: true, force: true });

      const status = await inspectVaultStatus({
        dataDir: dir,
        secretsDir: join(dir, "secrets"),
        pluginStateRootDir: join(dir, "plugin-state"),
        folders,
      });
      expect(status.hasSecrets).toBe(true);
      expect(status.missingFolders).toEqual([
        { folderId: gone.folderId, name: "Gone", path: gone.path },
      ]);
    } finally {
      db.close();
    }
  });

  it("exports a consistent hot snapshot excluding secrets, auth.json, and plugin CLI tools", async () => {
    const root = mkdtempSync(join(tmpdir(), "coco-vault-export-"));
    dirs.push(root);
    const dataDir = join(root, "vault");
    const destRoot = join(root, "backups-out");
    mkdirSync(dataDir);
    mkdirSync(destRoot);

    mkdirSync(join(dataDir, "secrets"), { recursive: true });
    writeFileSync(join(dataDir, "secrets", "deepseek.enc"), "secret", "utf8");
    mkdirSync(join(dataDir, "agent"), { recursive: true });
    writeFileSync(join(dataDir, "agent", "auth.json"), "token", "utf8");
    writeFileSync(join(dataDir, "agent", "notes.txt"), "keep", "utf8");
    mkdirSync(join(dataDir, "plugin-state", "studio.shotgrid", "tools", "shotgrid-cli"), {
      recursive: true,
    });
    writeFileSync(
      join(dataDir, "plugin-state", "studio.shotgrid", "tools", "shotgrid-cli", "bin.js"),
      "skip",
      "utf8",
    );
    writeFileSync(join(dataDir, "plugin-state", "studio.shotgrid", "state.json"), "keep", "utf8");
    await writeVaultUiPrefs(dataDir, { version: 1, theme: "light" });

    const db = await openDomainDb({ dbPath: join(dataDir, "coco.sqlite") });
    try {
      await expect(
        exportVaultSnapshot({ domainDb: db, dataDir, destRootDir: join(dataDir, "agent") }),
      ).rejects.toThrow(/不能将备份导出到当前数据目录内部/);

      const exported = await exportVaultSnapshot({
        domainDb: db,
        dataDir,
        destRootDir: destRoot,
      });

      const snapDbPath = join(exported.snapshotDir, "coco.sqlite");
      expect(existsSync(snapDbPath)).toBe(true);
      const checkDb = new DatabaseSync(snapDbPath, { readOnly: true });
      expect(checkDb.prepare("PRAGMA quick_check").get()?.quick_check).toBe("ok");
      checkDb.close();

      expect(existsSync(join(exported.snapshotDir, "ui-prefs.json"))).toBe(true);
      expect(existsSync(join(exported.snapshotDir, "agent", "notes.txt"))).toBe(true);
      expect(existsSync(join(exported.snapshotDir, "agent", "auth.json"))).toBe(false);
      expect(existsSync(join(exported.snapshotDir, "secrets"))).toBe(false);
      expect(
        existsSync(join(exported.snapshotDir, "plugin-state", "studio.shotgrid", "state.json")),
      ).toBe(true);
      expect(
        existsSync(join(exported.snapshotDir, "plugin-state", "studio.shotgrid", "tools")),
      ).toBe(false);

      const manifest = JSON.parse(readFileSync(exported.manifestPath, "utf8"));
      expect(manifest.format).toBe("coco-vault-backup");
      expect(manifest.version).toBe(1);
    } finally {
      db.close();
    }
  });
});
