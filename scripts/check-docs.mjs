import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { languages, localizedPages } from "../docs/pages.mjs";

const DOC_PAIRS = [
  ["docs/index.md", "docs/en/index.md"],
  ["docs/architecture.md", "docs/en/architecture.md"],
  ["docs/providers.md", "docs/en/providers.md"],
  ["docs/deployment.md", "docs/en/deployment.md"],
  ["docs/verification.md", "docs/en/verification.md"],
  ["verification/README.md", "verification/README.zh-CN.md"],
];

function stripFrontmatter(text) {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function readFormalModelNames(rootDir) {
  const checkPath = resolve(rootDir, "verification/check.mjs");
  if (!existsSync(checkPath)) return [];
  const source = readFileSync(checkPath, "utf8");
  const match = /const MODELS = \[([\s\S]*?)\];/.exec(source);
  if (!match?.[1]) return [];
  return [...match[1].matchAll(/"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
}

function collectValidRoutes() {
  const routes = new Set();
  for (const lang of languages) {
    for (const page of localizedPages(lang)) {
      routes.add(page.route);
      if (page.route.length > 1 && page.route.endsWith("/")) {
        routes.add(page.route.slice(0, -1));
      }
    }
  }
  return routes;
}

/**
 * Validates bilingual documentation structural parity, internal links,
 * route coverage from `docs/pages.mjs`, and formal model documentation parity.
 */
export function checkDocs(rootDir = process.cwd()) {
  const errors = [];
  const validRoutes = collectValidRoutes();
  const checkFile = (relPath) => existsSync(resolve(rootDir, relPath));

  // Verify every page declared in docs/pages.mjs has both zh and en Markdown sources.
  for (const page of localizedPages("zh")) {
    const key = page.key;
    const zhPath = key === "index" ? "docs/index.md" : `docs/${key}.md`;
    const enPath = key === "index" ? "docs/en/index.md" : `docs/en/${key}.md`;
    if (!checkFile(zhPath)) errors.push(`Missing Chinese docs page: ${zhPath}`);
    if (!checkFile(enPath)) errors.push(`Missing English docs page: ${enPath}`);
  }

  for (const [leftRel, rightRel] of DOC_PAIRS) {
    if (!checkFile(leftRel)) {
      errors.push(`Missing doc file: ${leftRel}`);
      continue;
    }
    if (!checkFile(rightRel)) {
      errors.push(`Missing translation pair: ${rightRel} (for ${leftRel})`);
      continue;
    }

    const leftRaw = readFileSync(resolve(rootDir, leftRel), "utf8");
    const rightRaw = readFileSync(resolve(rootDir, rightRel), "utf8");
    const leftBody = stripFrontmatter(leftRaw);
    const rightBody = stripFrontmatter(rightRaw);

    const leftHeadings = leftBody.match(/^#+/gm) ?? [];
    const rightHeadings = rightBody.match(/^#+/gm) ?? [];
    if (JSON.stringify(leftHeadings) !== JSON.stringify(rightHeadings)) {
      errors.push(
        `Heading parity mismatch: ${leftRel} (${leftHeadings.join(",")}) vs ${rightRel} (${rightHeadings.join(",")})`,
      );
    }

    const leftFences = leftBody.match(/^```[^\r\n]*/gm) ?? [];
    const rightFences = rightBody.match(/^```[^\r\n]*/gm) ?? [];
    if (JSON.stringify(leftFences) !== JSON.stringify(rightFences)) {
      errors.push(`Code fence parity mismatch: ${leftRel} vs ${rightRel}`);
    }

    const leftTables = (leftBody.match(/^\|/gm) ?? []).length;
    const rightTables = (rightBody.match(/^\|/gm) ?? []).length;
    if (leftTables !== rightTables) {
      errors.push(
        `Table row parity mismatch: ${leftRel} (${leftTables}) vs ${rightRel} (${rightTables})`,
      );
    }

    for (const [relPath, raw] of [
      [leftRel, leftRaw],
      [rightRel, rightRaw],
    ]) {
      const isDocsSite = relPath.startsWith("docs/");
      for (const match of raw.matchAll(/\]\(([^)]+)\)/g)) {
        const target = match[1];
        if (!target || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target) || target.startsWith("#")) continue;
        const clean = target.split("#")[0];
        if (!clean) continue;
        if (clean.startsWith("/")) {
          if (isDocsSite && !validRoutes.has(clean)) {
            errors.push(`${relPath}: unknown docs route "${target}"`);
          }
          continue;
        }
        const resolved = resolve(dirname(resolve(rootDir, relPath)), clean);
        if (!existsSync(resolved)) {
          errors.push(`${relPath}: broken relative link "${target}"`);
        }
      }
    }
  }

  // Validate root README relative links too.
  if (checkFile("README.md")) {
    const readme = readFileSync(resolve(rootDir, "README.md"), "utf8");
    for (const match of readme.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (!target || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target) || target.startsWith("#")) continue;
      const clean = target.split("#")[0];
      if (clean && !existsSync(resolve(rootDir, clean))) {
        errors.push(`README.md: broken relative link "${target}"`);
      }
    }
  }

  // Keep documented formal models aligned with verification/check.mjs.
  const models = readFormalModelNames(rootDir);
  for (const docPath of [
    "docs/verification.md",
    "docs/en/verification.md",
    "verification/README.md",
    "verification/README.zh-CN.md",
  ]) {
    if (!checkFile(docPath)) continue;
    const text = readFileSync(resolve(rootDir, docPath), "utf8");
    for (const model of models) {
      if (!text.includes(`\`${model}\``)) {
        errors.push(`${docPath}: missing formal model documentation for \`${model}\``);
      }
    }
  }

  return { errors, checkedPairs: DOC_PAIRS.length, modelCount: models.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = checkDocs();
  if (result.errors.length > 0) {
    console.error("Documentation check failed:");
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  assert.ok(result.checkedPairs > 0);
  console.log(
    `Checked ${result.checkedPairs} bilingual doc pairs, routes, links, and ${result.modelCount} formal models.`,
  );
}
