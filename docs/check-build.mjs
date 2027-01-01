import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { base, languages, localizedPages } from "./pages.mjs";

const output = join(import.meta.dirname, "dist");

function resolveRouteFile(route) {
  const rel = route.replace(/^\/+|\/+$/g, "");
  if (!rel) return join(output, "index.html");
  const asIndex = join(output, rel, "index.html");
  if (existsSync(asIndex)) return asIndex;
  return join(output, `${rel}.html`);
}

for (const language of languages) {
  for (const { key, route } of localizedPages(language)) {
    const htmlPath = resolveRouteFile(route);
    assert.ok(existsSync(htmlPath), `Missing rendered page: ${route} (${htmlPath})`);
    // Rspress's default homepage silently omits Markdown below the frontmatter.
    if (key === "index") {
      const html = readFileSync(htmlPath, "utf8");
      assert.match(html, /<main\b[\s\S]*<blockquote\b/, `Missing walkthrough on ${route}`);
    }
  }
}

let checked = 0;
for (const file of readdirSync(output, { recursive: true }).filter((name) =>
  name.endsWith(".html"),
)) {
  const source = readFileSync(join(output, file), "utf8");
  const page = new URL(base + file.replaceAll("\\", "/"), "https://docs.invalid");
  for (const [, href] of source.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
    const target = new URL(href.replaceAll("&amp;", "&"), page);
    assert.ok(target.pathname.startsWith(base), `${file}: link escaped deployment base: ${href}`);
    const relTarget = decodeURIComponent(target.pathname.slice(base.length));
    let targetPath = join(output, relTarget);
    if (existsSync(targetPath) && statSync(targetPath).isDirectory()) {
      targetPath = join(targetPath, "index.html");
    } else if (!existsSync(targetPath) && existsSync(`${targetPath}.html`)) {
      targetPath = `${targetPath}.html`;
    }
    assert.ok(existsSync(targetPath), `${file}: broken static link: ${href}`);
    checked += 1;
  }
}

assert.ok(checked > 0, "Expected local links and assets in the rendered docs site.");
console.log(`Checked ${checked} static links and assets under ${base}.`);
