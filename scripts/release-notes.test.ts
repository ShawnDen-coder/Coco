import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractReleaseNotes, syncDesktopVersion } from "./release-notes.mjs";

function makeReader(files: Record<string, string>) {
  return (path: string) => {
    const content = files[path];
    if (content === undefined) throw new Error(`Missing fixture file: ${path}`);
    return content;
  };
}

describe("extractReleaseNotes", () => {
  it("extracts matching changelog notes for a valid vX.Y.Z tag", () => {
    const read = makeReader({
      "apps/desktop/package.json": JSON.stringify({ name: "@coco/desktop", version: "0.2.0" }),
      "CHANGELOG.md": [
        "# Changelog",
        "",
        "- - -",
        "## v0.2.0 - 2026-12-30",
        "### Features",
        "- Add automated release pipeline",
        "",
        "- - -",
        "## v0.1.0 - 2026-12-01",
        "- Initial release",
      ].join("\n"),
    });

    const result = extractReleaseNotes("v0.2.0", read);
    expect(result.tag).toBe("v0.2.0");
    expect(result.version).toBe("0.2.0");
    expect(result.name).toBe("@coco/desktop");
    expect(result.notes).toContain("## v0.2.0 - 2026-12-30");
    expect(result.notes).toContain("Add automated release pipeline");
    expect(result.notes).not.toContain("v0.1.0");
  });

  it("rejects malformed tags, placeholder versions, mismatched manifests, and missing notes", () => {
    const baseFiles = {
      "apps/desktop/package.json": JSON.stringify({ name: "@coco/desktop", version: "0.2.0" }),
      "CHANGELOG.md": "# Changelog\n\n- - -\n## v0.1.0 - 2026-12-01\n- Old\n",
    };
    const read = makeReader(baseFiles);

    expect(() => extractReleaseNotes("0.2.0", read)).toThrow(/vX\.Y\.Z/);
    expect(() => extractReleaseNotes("v0.0.0", read)).toThrow(/0\.0\.0/);
    expect(() => extractReleaseNotes("v0.3.0", read)).toThrow(/does not match/);
    expect(() => extractReleaseNotes("v0.2.0", read)).toThrow(/release section/);
  });
});

describe("syncDesktopVersion", () => {
  it("updates apps/desktop/package.json only when the expected version matches", () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-release-notes-"));
    try {
      const manifestPath = join(dir, "package.json");
      writeFileSync(manifestPath, '{\n  "name": "@coco/desktop",\n  "version": "0.1.0"\n}\n');

      expect(() =>
        syncDesktopVersion({ nextVersion: "0.2.0", expectedVersion: "0.0.9", manifestPath }),
      ).toThrow(/expected "0\.0\.9"/);
      expect(() =>
        syncDesktopVersion({ nextVersion: "bad", expectedVersion: "0.1.0", manifestPath }),
      ).toThrow(/Invalid target semver/);

      const synced = syncDesktopVersion({
        nextVersion: "0.2.0",
        expectedVersion: "0.1.0",
        manifestPath,
      });
      expect(synced).toEqual({ previousVersion: "0.1.0", nextVersion: "0.2.0" });
      expect(JSON.parse(readFileSync(manifestPath, "utf8")).version).toBe("0.2.0");
      expect(readFileSync(manifestPath, "utf8").endsWith("\n")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves CRLF endings when present", () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-release-notes-eol-"));
    try {
      const manifestPath = join(dir, "sub", "package.json");
      mkdirSync(join(dir, "sub"), { recursive: true });
      writeFileSync(manifestPath, '{\r\n  "version": "0.1.0"\r\n}\r\n');
      syncDesktopVersion({ nextVersion: "0.1.1", expectedVersion: "0.1.0", manifestPath });
      expect(readFileSync(manifestPath, "utf8")).toBe('{\r\n  "version": "0.1.1"\r\n}\r\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
