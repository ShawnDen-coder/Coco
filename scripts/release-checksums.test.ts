import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mergeChecksumFiles, sha256File, stagePlatformArtifacts } from "./release-checksums.mjs";

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "coco-checksums-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-checksums", () => {
  it("computes streaming sha256 matching crypto.createHash", async () => {
    const dir = makeTempDir();
    const file = join(dir, "installer.bin");
    const payload = Buffer.from("coco-multiplatform-release-payload");
    writeFileSync(file, payload);
    const expected = createHash("sha256").update(payload).digest("hex");
    expect(await sha256File(file)).toBe(expected);
  });

  it("stages only matching installer extensions and writes deterministic manifests", async () => {
    const releaseDir = makeTempDir();
    const outDir = makeTempDir();
    writeFileSync(join(releaseDir, "Coco-0.1.0-x64-Setup.exe"), "win-installer");
    writeFileSync(join(releaseDir, "Coco-0.1.0-x64-Setup.exe.blockmap"), "ignore-me");
    writeFileSync(join(releaseDir, "latest.yml"), "ignore-me");

    const result = await stagePlatformArtifacts({
      releaseDir,
      outDir,
      ext: ".exe",
      platformId: "windows",
    });

    expect(result.files).toEqual(["Coco-0.1.0-x64-Setup.exe"]);
    const expectedHash = createHash("sha256").update("win-installer").digest("hex");
    expect(readFileSync(result.manifestPath, "utf8")).toBe(
      `${expectedHash}  Coco-0.1.0-x64-Setup.exe\n`,
    );
    await expect(
      stagePlatformArtifacts({ releaseDir, outDir, ext: ".dmg", platformId: "macos" }),
    ).rejects.toThrow(/No \*\.dmg artifact found/);
  });

  it("preserves untouched platform hashes on partial rerun and updates rebuilt files", () => {
    const hashLinux = "a".repeat(64);
    const hashMac = "b".repeat(64);
    const hashWinOld = "c".repeat(64);
    const hashWinNew = "d".repeat(64);

    const merged = mergeChecksumFiles({
      existingText: [
        `${hashLinux}  Coco-0.1.0-x86_64.AppImage`,
        `${hashMac}  Coco-0.1.0-arm64.dmg`,
        `${hashWinOld}  Coco-0.1.0-x64-Setup.exe`,
        "",
      ].join("\n"),
      additions: [
        {
          label: "SHA256SUMS-windows.txt",
          text: `${hashWinNew}  Coco-0.1.0-x64-Setup.exe\n`,
        },
      ],
    });

    expect(merged).toBe(
      [
        `${hashMac}  Coco-0.1.0-arm64.dmg`,
        `${hashWinNew}  Coco-0.1.0-x64-Setup.exe`,
        `${hashLinux}  Coco-0.1.0-x86_64.AppImage`,
        "",
      ].join("\n"),
    );
  });

  it("rejects malformed checksum lines", () => {
    expect(() =>
      mergeChecksumFiles({
        existingText: "not-a-valid-checksum\n",
      }),
    ).toThrow(/Malformed checksum line/);
  });
});
