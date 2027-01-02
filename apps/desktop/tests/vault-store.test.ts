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
  });
});
