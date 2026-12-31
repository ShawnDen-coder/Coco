import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { resolveCocoDataDir } from "../main/profile-path";

const roots: string[] = [];
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "coco-home-"));
  roots.push(home);
  return { home, userData: join(home, "AppData", "Coco") };
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
it("selects the Coco home for new installations and keeps test and explicit roots separate", () => {
  const options = fixture();
  expect(resolveCocoDataDir(options)).toBe(join(options.home, ".coco"));
  expect(resolveCocoDataDir({ ...options, testProfile: true })).toBe(
    join(options.userData, "data"),
  );
  const dataDir = join(options.home, "portable");
  expect(resolveCocoDataDir({ ...options, dataDir })).toBe(dataDir);
});
it("preserves existing profiles and requires an explicit choice when there are two", () => {
  const options = fixture();
  const legacy = join(options.userData, "data");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "coco.sqlite"), "");
  expect(resolveCocoDataDir(options)).toBe(legacy);
  const current = join(options.home, ".coco");
  mkdirSync(current);
  writeFileSync(join(current, "coco.sqlite"), "");
  expect(() => resolveCocoDataDir(options)).toThrow(/DATA_DIR/);
  expect(resolveCocoDataDir({ ...options, dataDir: current })).toBe(current);
});
it("refuses to take over a non-Coco home or redirect credential storage", () => {
  const options = fixture();
  const dataDir = join(options.home, ".coco");
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "unrelated.txt"), "do not change");
  expect(() => resolveCocoDataDir(options)).toThrow(/无法确认/);
  symlinkSync(options.home, join(dataDir, "secrets"), "junction");
  expect(() => resolveCocoDataDir({ ...options, dataDir })).toThrow(/凭据/);
});
it("rejects CLI directories, including indirect paths through a junction", () => {
  const options = fixture();
  const cli = join(options.home, ".pi", "agent");
  mkdirSync(cli, { recursive: true });
  const alias = join(options.home, "alias");
  symlinkSync(cli, alias, "junction");
  for (const dataDir of [cli, join(alias, "data"), options.home])
    expect(() => resolveCocoDataDir({ ...options, dataDir })).toThrow(/Pi/);
});
