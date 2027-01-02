import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadVaultRegistry,
  recordVaultPath,
  resolveInitialVaultDir,
  saveVaultRegistry,
  validateVaultSelection,
} from "../main/vault-store";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("vault-store", () => {
  it("persists current and recent vault paths in order", () => {
    const userData = mkdtempSync(join(tmpdir(), "coco-vault-reg-"));
    dirs.push(userData);
    const first = join(userData, "v1");
    const second = join(userData, "v2");

    let reg = loadVaultRegistry(userData);
    expect(reg.recentPaths).toEqual([]);

    reg = recordVaultPath(reg, first);
    reg = recordVaultPath(reg, second);
    reg = recordVaultPath(reg, first);
    saveVaultRegistry(userData, reg);

    expect(loadVaultRegistry(userData)).toEqual({
      currentPath: resolve(first),
      recentPaths: [resolve(first), resolve(second)],
    });
  });

  it("validates create/open targets safely and honors env override", () => {
    const root = mkdtempSync(join(tmpdir(), "coco-vault-val-"));
    dirs.push(root);
    const home = join(root, "home");
    const userData = join(root, "userData");
    const emptyDir = join(root, "empty-vault");
    const validVault = join(root, "existing-vault");
    const randomDir = join(root, "random-docs");
    mkdirSync(home);
    mkdirSync(userData);
    mkdirSync(emptyDir);
    mkdirSync(validVault);
    writeFileSync(join(validVault, "coco.sqlite"), "stub", "utf8");
    mkdirSync(randomDir);
    writeFileSync(join(randomDir, "notes.txt"), "unrelated", "utf8");

    expect(validateVaultSelection({ home, userData, candidate: emptyDir, mode: "create" })).toBe(
      resolve(emptyDir),
    );
    expect(() =>
      validateVaultSelection({ home, userData, candidate: randomDir, mode: "create" }),
    ).toThrow(/空文件夹/);
    expect(() =>
      validateVaultSelection({ home, userData, candidate: randomDir, mode: "open" }),
    ).toThrow(/不是 Coco 数据目录/);
    expect(validateVaultSelection({ home, userData, candidate: validVault, mode: "open" })).toBe(
      resolve(validVault),
    );

    saveVaultRegistry(userData, recordVaultPath({ recentPaths: [] }, validVault));
    expect(resolveInitialVaultDir({ home, userData }).dataDir).toBe(resolve(validVault));
    expect(resolveInitialVaultDir({ home, userData, envDataDir: emptyDir })).toMatchObject({
      dataDir: resolve(emptyDir),
      isEnvOverride: true,
    });

    const missingVault = join(root, "missing-vault");
    expect(() =>
      validateVaultSelection({ home, userData, candidate: missingVault, mode: "open" }),
    ).toThrow(/不存在/);
    expect(
      validateVaultSelection({ home, userData, candidate: missingVault, mode: "create" }),
    ).toBe(resolve(missingVault));
    const filePath = join(root, "not-a-dir.txt");
    writeFileSync(filePath, "file", "utf8");
    expect(() =>
      validateVaultSelection({ home, userData, candidate: filePath, mode: "open" }),
    ).toThrow(/普通文件/);
  });

  it("handles corrupt registry files, caps recent paths, and falls back when current vault vanishes", () => {
    const root = mkdtempSync(join(tmpdir(), "coco-vault-fallback-"));
    dirs.push(root);
    const home = join(root, "home");
    const userData = join(root, "userData");
    mkdirSync(home);
    mkdirSync(userData);

    writeFileSync(join(userData, "vaults.json"), "{broken", "utf8");
    expect(loadVaultRegistry(userData)).toEqual({ recentPaths: [] });
    writeFileSync(join(userData, "vaults.json"), '["not-an-object"]', "utf8");
    expect(loadVaultRegistry(userData)).toEqual({ recentPaths: [] });

    let reg = { recentPaths: [] as string[] };
    for (let i = 0; i < 10; i++) {
      reg = recordVaultPath(reg, join(root, `vault-${i}`));
    }
    expect(reg.recentPaths).toHaveLength(8);
    expect(reg.recentPaths[0]).toBe(resolve(root, "vault-9"));

    if (process.platform === "win32") {
      const upper = resolve(root, "VAULT-9");
      const deduped = recordVaultPath(reg, upper);
      expect(deduped.recentPaths).toHaveLength(8);
      expect(deduped.recentPaths[0]).toBe(upper);
    }

    const gone = join(root, "deleted-vault");
    saveVaultRegistry(userData, recordVaultPath({ recentPaths: [] }, gone));
    const resolved = resolveInitialVaultDir({ home, userData });
    expect(resolved.isEnvOverride).toBe(false);
    expect(resolved.dataDir).toBe(resolve(home, ".coco"));
  });
});
