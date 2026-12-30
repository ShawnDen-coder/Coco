import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const TAG_RE = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const APP_MANIFEST_PATH = "apps/desktop/package.json";
const CHANGELOG_PATH = "CHANGELOG.md";

/**
 * Validates a desktop release tag (`vX.Y.Z`) against `apps/desktop/package.json`
 * and extracts the matching top release section from `CHANGELOG.md`.
 */
export function extractReleaseNotes(tag, read = (path) => readFileSync(path, "utf8")) {
  const match = TAG_RE.exec(tag);
  assert.ok(match, `Expected tag in format vX.Y.Z (got "${tag}")`);
  const version = match[1];
  assert.notEqual(version, "0.0.0", "Refusing unreleased placeholder version 0.0.0");

  const pkg = JSON.parse(read(APP_MANIFEST_PATH));
  assert.equal(
    pkg.version,
    version,
    `Tag ${tag} does not match ${APP_MANIFEST_PATH} version "${pkg.version}"`,
  );

  const changelog = read(CHANGELOG_PATH);
  const sections = changelog.split(/^- - -\r?$/m);
  const escapedTag = tag.replaceAll(".", "\\.");
  const escapedVersion = version.replaceAll(".", "\\.");
  const sectionRe = new RegExp(
    `^##\\s+(?:\\[(?:${escapedTag}|${escapedVersion})\\]\\([^)]+\\)|(?:${escapedTag}|${escapedVersion}))(?:\\s+-\\s+|\\s*$)`,
  );
  const notes = sections.map((s) => s.trim()).find((s) => sectionRe.test(s));

  assert.ok(notes, `Expected ${CHANGELOG_PATH} to contain a release section for ${tag}`);
  return { tag, version, name: pkg.name, notes };
}

/**
 * Synchronizes `apps/desktop/package.json` during `cog bump`, refusing to overwrite
 * a manifest whose current version does not match the expected previous version.
 */
export function syncDesktopVersion({
  nextVersion,
  expectedVersion,
  manifestPath = resolve(APP_MANIFEST_PATH),
}) {
  assert.ok(SEMVER_RE.test(nextVersion), `Invalid target semver "${nextVersion}"`);
  assert.ok(SEMVER_RE.test(expectedVersion), `Invalid expected semver "${expectedVersion}"`);

  const raw = readFileSync(manifestPath, "utf8");
  const pkg = JSON.parse(raw);
  assert.equal(
    pkg.version,
    expectedVersion,
    `Refusing version bump: ${manifestPath} has "${pkg.version}", expected "${expectedVersion}"`,
  );
  pkg.version = nextVersion;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const serialized = `${JSON.stringify(pkg, null, 2)}${raw.endsWith("\n") ? "\n" : ""}`.replaceAll(
    "\n",
    eol,
  );
  writeFileSync(manifestPath, serialized, "utf8");
  return { previousVersion: expectedVersion, nextVersion };
}

function main(argv) {
  if (argv[0] === "--sync-version") {
    const nextVersion = argv[1];
    const expectedIdx = argv.indexOf("--expected");
    const expectedVersion = expectedIdx === -1 ? "" : (argv[expectedIdx + 1] ?? "");
    const res = syncDesktopVersion({ nextVersion, expectedVersion });
    console.log(`Synced ${APP_MANIFEST_PATH}: ${res.previousVersion} -> ${res.nextVersion}`);
    return;
  }

  const tag = argv[0];
  const outputPath = argv[1];
  assert.ok(tag, "Usage: node scripts/release-notes.mjs <vX.Y.Z> [notes.md]");
  const result = extractReleaseNotes(tag);
  if (outputPath) {
    writeFileSync(outputPath, `${result.notes}\n`, "utf8");
  }
  console.log(`tag=${result.tag}\nversion=${result.version}\nname=${result.name}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
