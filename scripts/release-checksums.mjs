import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const CHECKSUM_LINE_RE = /^([0-9a-f]{64}) {2}(.+)$/;

/**
 * Computes the SHA-256 hex digest of a file via streaming so large installers
 * are not buffered in memory.
 */
export async function sha256File(filePath) {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * Copies matching installer artifacts into `outDir` and writes a deterministic
 * `SHA256SUMS-<platformId>.txt` manifest.
 */
export async function stagePlatformArtifacts({ releaseDir, outDir, ext, platformId }) {
  assert.ok(releaseDir && outDir && ext && platformId, "Missing required staging arguments");
  mkdirSync(outDir, { recursive: true });
  const entries = readdirSync(releaseDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => entry.name)
    .sort();
  assert.ok(entries.length > 0, `No *${ext} artifact found in ${releaseDir}`);

  const lines = [];
  for (const name of entries) {
    const src = join(releaseDir, name);
    const dst = join(outDir, name);
    copyFileSync(src, dst);
    const digest = await sha256File(dst);
    lines.push(`${digest}  ${name}`);
  }
  const manifestPath = join(outDir, `SHA256SUMS-${platformId}.txt`);
  writeFileSync(manifestPath, `${lines.join("\n")}\n`, "utf8");
  return { files: entries, manifestPath };
}

/**
 * Merges checksum manifests by filename so partial platform reruns preserve
 * checksums for untouched platforms while updating rebuilt artifacts.
 */
export function mergeChecksumFiles({ existingText = "", additions = [] }) {
  const byName = new Map();
  const ingest = (text, label) => {
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const match = CHECKSUM_LINE_RE.exec(line);
      assert.ok(match, `Malformed checksum line in ${label}: "${line}"`);
      byName.set(match[2], match[1]);
    }
  };

  ingest(existingText, "existing SHA256SUMS.txt");
  for (const item of additions) {
    ingest(item.text, item.label ?? "platform manifest");
  }

  const sorted = [...byName.entries()].sort(([a], [b]) => a.localeCompare(b));
  return sorted.length > 0
    ? `${sorted.map(([name, digest]) => `${digest}  ${name}`).join("\n")}\n`
    : "";
}

async function main(argv) {
  const mode = argv[0];
  if (mode === "stage") {
    const [, platformId, ext, outDir, releaseDir = "release"] = argv;
    assert.ok(
      platformId && ext && outDir,
      "Usage: node scripts/release-checksums.mjs stage <platformId> <ext> <outDir> [releaseDir]",
    );
    const result = await stagePlatformArtifacts({ releaseDir, outDir, ext, platformId });
    console.log(`Staged ${result.files.length} artifact(s): ${result.files.join(", ")}`);
    return;
  }

  if (mode === "merge") {
    const [, artifactsDir, existingPath] = argv;
    assert.ok(
      artifactsDir,
      "Usage: node scripts/release-checksums.mjs merge <artifactsDir> [existingChecksumsFile]",
    );
    const existingText =
      existingPath && existsSync(existingPath) ? readFileSync(existingPath, "utf8") : "";
    const manifestNames = readdirSync(artifactsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^SHA256SUMS-.+\.txt$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    assert.ok(
      manifestNames.length > 0 || existingText.trim().length > 0,
      `No checksum manifests found in ${artifactsDir}`,
    );
    const additions = manifestNames.map((name) => ({
      label: name,
      text: readFileSync(join(artifactsDir, name), "utf8"),
    }));
    const merged = mergeChecksumFiles({ existingText, additions });
    writeFileSync(join(artifactsDir, "SHA256SUMS.txt"), merged, "utf8");
    console.log(
      `Merged ${manifestNames.length} platform manifest(s) into ${join(artifactsDir, "SHA256SUMS.txt")}`,
    );
    return;
  }

  throw new Error("Usage: node scripts/release-checksums.mjs <stage|merge> ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
