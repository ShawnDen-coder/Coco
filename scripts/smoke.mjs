import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright";

const desktop = resolve("apps/desktop");
const require = createRequire(join(desktop, "package.json"));
const profile = await mkdtemp(join(tmpdir(), "coco-smoke-"));
const dataDir = join(profile, "data");
const packaged = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const executablePath = packaged ? resolve(packaged) : require("electron");
let app;
try {
  const env = {
    ...process.env,
    COCO_TEST_PROFILE: profile,
    DATA_DIR: dataDir,
    DEEPSEEK_API_KEY: "",
    COCO_DEV_PORT: "",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    executablePath,
    args: [...(packaged ? [] : [desktop]), `--user-data-dir=${profile}`],
    env,
    timeout: 20000,
  });
  app.process().stderr.on("data", (data) => console.error(String(data).slice(0, 480)));
  const page = await app.firstWindow({ timeout: 15000 });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("404 (Not Found)"))
      errors.push(msg.text().slice(0, 400));
  });
  page.setDefaultTimeout(12000);
  const ready = async () => {
    try {
      await page.locator('[aria-label="设置"]').first().waitFor();
    } catch (err) {
      console.error((await page.locator("body").innerText()).slice(0, 300));
      throw err;
    }
    assert.equal(page.url(), "coco://app/index.html");
    assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  };
  await ready();
  // Bundle the real client separately so the installed UI needs no test-only bridge.
  const { build } = require("vite");
  const bundle = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: join(desktop, "renderer/lib/orpc.ts"),
        name: "SmokeClient",
        formats: ["iife"],
      },
    },
  });
  const source = bundle[0].output[0].code;
  await page.evaluate(`${source};globalThis.smokeRpc=SmokeClient.orpc;void 0`);
  const result = await page.evaluate(async () => {
    const rpc = globalThis.smokeRpc;
    const snapshot = await rpc.chat.getSnapshot();
    const plugins = await rpc.plugin.list();
    const weather = plugins.available.find((p) => p.name === "studio.weather");
    if (!weather) throw new Error("Bundled Weather plugin missing");
    try {
      await rpc.plugin.install({ dir: `${weather.sourceDir}/..` });
      throw new Error("arbitrary plugin directory accepted");
    } catch (error) {
      if (error.code !== "BAD_REQUEST") throw error;
    }
    await rpc.plugin.install({ dir: weather.sourceDir });
    const [plugin] = await rpc.plugin.webList();
    if (!plugin.entryUrl.startsWith("coco://app/plugins/")) throw new Error(plugin.entryUrl);
    await import(plugin.entryUrl);
    for (const path of ["server.js", "server/forecast.js", "plugin.json"]) {
      const response = await fetch(new URL(path, plugin.entryUrl));
      if (response.status !== 404) throw new Error("private plugin resource available");
    }

    const reset = await rpc.chat.reset();
    const controller = new AbortController();
    const iterator = await rpc.chat.subscribe(
      { afterSeq: snapshot.lastSeq },
      { signal: controller.signal },
    );
    const events = [];
    try {
      for await (const event of iterator) {
        events.push(event.type);
        if (event.type === "session_reset") break;
        if (events.length > 20) throw new Error("Missing reset");
      }
    } finally {
      controller.abort();
    }
    const attachment = await rpc.chat.importAttachment({
      file: new File(["coco"], "smoke.txt", { type: "text/plain" }),
    });
    return { events, sessionId: reset.sessionId, attachment };
  });
  assert(result.events.includes("session_reset"));
  assert.equal(await readFile(result.attachment.path, "utf8"), "coco");
  console.log("MessagePort RPC, streamed reset, cancellation and attachment passed.");
  if (process.platform === "win32") {
    const secret = "sk-desktop-smoke-fake-credential";
    const providers = await page.evaluate(
      (apiKey) => globalThis.smokeRpc.provider.setApiKey({ providerId: "deepseek", apiKey }),
      secret,
    );
    assert.equal(providers[0].configured, true);
    assert(!JSON.stringify(providers).includes(secret));
    const encrypted = await readFile(join(dataDir, "secrets", "deepseek.enc"));
    assert(!encrypted.includes(secret));
    assert.equal(
      await app.evaluate(
        async ({ safeStorage }, bytes) =>
          (await safeStorage.decryptStringAsync(Buffer.from(bytes))).result,
        [...encrypted],
      ),
      secret,
    );
    await page.evaluate(() => globalThis.smokeRpc.provider.logout({ providerId: "deepseek" }));
    await assert.rejects(readFile(join(dataDir, "secrets", "deepseek.enc")), { code: "ENOENT" });
  }
  const loaded = page.waitForResponse(
    (response) =>
      response.url().includes("/plugins/studio.weather/") &&
      response.url().endsWith("/web.js") &&
      response.ok(),
  );
  await page.reload();
  await ready();
  await loaded;
  if (process.argv.includes("--settings")) {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1440, 900),
    );
    await page.locator('button[aria-label="设置"]').first().click();
    const dialog = page.locator('div[aria-label="设置"] .coco-glass-sheet');
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert(box && box.width >= 960 && box.height >= 700, JSON.stringify(box));
  }
  assert.deepEqual(errors, []);
  console.log("Desktop smoke passed: isolated renderer, runtime snapshot and reload.");
} finally {
  if (app) {
    await app.close();
    await assert.rejects(readFile(join(dataDir, ".coco.lock")), { code: "ENOENT" });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
