import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveElectronDist } from "./electron-dist.mjs";

describe("electron-builder unpacked distribution", () => {
  const dist = resolve("project with spaces", "electron", "dist");

  it("passes the directory containing Electron.app, not the executable directory", () => {
    const executable = join(dist, "Electron.app", "Contents", "MacOS", "Electron");
    expect(resolveElectronDist(executable, "darwin")).toBe(dist);
  });

  it("rejects an unexpected macOS layout instead of copying an unrelated ancestor", () => {
    expect(() => resolveElectronDist(join(dist, "Electron"), "darwin")).toThrow(
      "Expected Electron.app/Contents/MacOS",
    );
  });

  it.each([
    ["win32", "electron.exe"],
    ["linux", "electron"],
  ])("keeps the executable directory on %s", (platform, name) => {
    expect(resolveElectronDist(join(dist, name), platform)).toBe(dist);
  });
});
