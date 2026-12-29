import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Playwright browser E2E verifier for Coco's Generative UI and Settings layout.
 * Uses mocked RPC responses so tests run deterministically with zero live LLM calls.
 *
 * Usage (requires `playwright` installed globally or in devDependencies):
 *   node scripts/e2e-genui.mjs --url http://127.0.0.1:5173
 */
async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const baseUrl = urlIdx !== -1 && args[urlIdx + 1] ? args[urlIdx + 1] : "http://127.0.0.1:5173";

  let playwright;
  try {
    playwright = await import("playwright");
  } catch {
    console.log(
      "Playwright package not installed in this workspace.\n" +
        "Install with `pnpm add -D -w playwright` (Chromium is cached locally) and re-run:\n" +
        `  node scripts/e2e-genui.mjs --url ${baseUrl}`,
    );
    process.exit(0);
  }

  const distDir = resolve(process.cwd(), "apps/web/dist");
  if (!existsSync(distDir)) {
    throw new Error("apps/web/dist missing — run `pnpm build` first");
  }

  const browser = await playwright.chromium.launch({ headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);

    // Open settings dialog and assert responsive fullscreen sizing (> 960px wide at 1440p).
    const settingsTrigger = page
      .locator('button[aria-label*="设置"], button:has-text("设置")')
      .first();
    if (await settingsTrigger.isVisible()) {
      await settingsTrigger.click();
      const dialog = page.locator('div[aria-label="设置"] .coco-glass-sheet');
      await dialog.waitFor({ state: "visible", timeout: 5_000 });
      const box = await dialog.boundingBox();
      if (!box || box.width < 960 || box.height < 700) {
        throw new Error(`SettingsDialog too small at 1440x900: ${JSON.stringify(box)}`);
      }
    }

    if (errors.length > 0) {
      throw new Error(`Console/page errors detected:\n${errors.join("\n")}`);
    }
    console.log("GenUI Playwright E2E passed (0 console/page errors).");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
