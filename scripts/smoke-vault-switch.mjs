import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { _electron as electron } from "playwright";
import {
  DEFAULT_RESPAWN_DELAY_MS,
  DEV_RELAUNCH_EXIT_CODE,
} from "../apps/desktop/scripts/dev-relaunch.mjs";
import { openDomainDb } from "../packages/runtime/dist/domain/storage/db.js";

const desktopDir = resolve("apps/desktop");
const distDir = join(desktopDir, "dist");
const require = createRequire(join(desktopDir, "package.json"));
const electronExecutable = require("electron");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function startStaticRendererServer(rootDir) {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(async (req, res) => {
      try {
        const reqPath = (req.url || "/").split("?")[0] || "/";
        const rel = normalize(reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, ""));
        const filePath = resolve(rootDir, rel);
        if (!filePath.startsWith(resolve(rootDir))) {
          res.writeHead(403).end("forbidden");
          return;
        }
        const target = existsSync(filePath) ? filePath : join(rootDir, "index.html");
        const content = await readFile(target);
        res.writeHead(200, {
          "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream",
        });
        res.end(content);
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
    server.once("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rejectServer(new Error("Static renderer server did not bind to loopback"));
        return;
      }
      resolveServer({ server, port: addr.port });
    });
  });
}

async function seedVault(dir, uiPrefs) {
  await mkdir(dir, { recursive: true });
  const db = await openDomainDb({ dbPath: join(dir, "coco.sqlite") });
  db.close();
  await writeFile(join(dir, "ui-prefs.json"), JSON.stringify(uiPrefs, null, 2), "utf8");
}

function buildIsolatedEnv(root, port) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.COCO_TEST_PROFILE;
  delete env.DATA_DIR;
  delete env.DEEPSEEK_API_KEY;
  env.COCO_DEV_PORT = String(port);
  env.HOME = join(root, "home");
  env.USERPROFILE = join(root, "home");
  env.APPDATA = join(root, "appdata");
  env.LOCALAPPDATA = join(root, "localappdata");
  env.XDG_CONFIG_HOME = join(root, "config");
  return env;
}

const root = await mkdtemp(join(tmpdir(), "coco-vault-switch-"));
const userDataDir = join(root, "user-data");
const vaultA = join(root, "vault-a");
const vaultB = join(root, "vault-b");
let server;
let activeApp;

try {
  await Promise.all([
    mkdir(userDataDir, { recursive: true }),
    mkdir(join(root, "home"), { recursive: true }),
    mkdir(join(root, "appdata"), { recursive: true }),
    mkdir(join(root, "localappdata"), { recursive: true }),
    mkdir(join(root, "config"), { recursive: true }),
    seedVault(vaultA, { version: 1, theme: "dark", appPrefs: { fontSize: "larger" } }),
    seedVault(vaultB, { version: 1, theme: "light", appPrefs: { fontSize: "smaller" } }),
  ]);

  await writeFile(
    join(userDataDir, "vaults.json"),
    JSON.stringify({ currentPath: vaultA, recentPaths: [vaultA, vaultB] }, null, 2),
    "utf8",
  );

  const started = await startStaticRendererServer(distDir);
  server = started.server;
  const env = buildIsolatedEnv(root, started.port);

  // First boot: should open Vault A with fontSize="larger".
  const firstApp = await electron.launch({
    executablePath: electronExecutable,
    args: [`--user-data-dir=${userDataDir}`, desktopDir],
    env,
    cwd: desktopDir,
  });
  activeApp = firstApp;
  const firstExitPromise = new Promise((resolveExit) => {
    firstApp.process().once("exit", (code) => resolveExit(code));
  });

  const pageA = await firstApp.firstWindow();
  await pageA.waitForFunction(() => Boolean(window.cocoDesktop?.getVaultInfo), undefined, {
    timeout: 20_000,
  });
  const infoA = await pageA.evaluate(() => window.cocoDesktop.getVaultInfo());
  assert.equal(infoA.currentPath, resolve(vaultA));
  assert.equal(infoA.isEnvOverride, false);
  await pageA.waitForFunction(
    () => document.documentElement.dataset.fontSize === "larger",
    undefined,
    { timeout: 20_000 },
  );

  // Trigger real IPC vault switch to Vault B; dev mode must exit with code 75.
  const switchRes = await pageA.evaluate(
    (target) => window.cocoDesktop.selectRecentVault(target),
    vaultB,
  );
  assert.deepEqual(switchRes, { ok: true, path: resolve(vaultB) });

  const firstExitCode = await Promise.race([
    firstExitPromise,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error("First Electron instance did not exit after switch")),
        15_000,
      ),
    ),
  ]);
  activeApp = undefined;
  assert.equal(firstExitCode, DEV_RELAUNCH_EXIT_CODE);

  // Mirror dev-relaunch.mjs pause before respawning with the same userData and port.
  await new Promise((r) => setTimeout(r, DEFAULT_RESPAWN_DELAY_MS));

  const stderrChunks = [];
  const secondApp = await electron.launch({
    executablePath: electronExecutable,
    args: [`--user-data-dir=${userDataDir}`, desktopDir],
    env,
    cwd: desktopDir,
  });
  activeApp = secondApp;
  secondApp.process().stderr?.on("data", (chunk) => stderrChunks.push(chunk.toString("utf8")));

  const pageB = await secondApp.firstWindow();
  await pageB.waitForFunction(() => Boolean(window.cocoDesktop?.getVaultInfo), undefined, {
    timeout: 20_000,
  });
  const infoB = await pageB.evaluate(() => window.cocoDesktop.getVaultInfo());
  assert.equal(infoB.currentPath, resolve(vaultB));
  assert.equal(infoB.isEnvOverride, false);
  await pageB.waitForFunction(
    () => document.documentElement.dataset.fontSize === "smaller",
    undefined,
    { timeout: 20_000 },
  );

  // Confirm neither vault's ui-prefs.json was clobbered by stale localStorage.
  const prefsA = JSON.parse(await readFile(join(vaultA, "ui-prefs.json"), "utf8"));
  const prefsB = JSON.parse(await readFile(join(vaultB, "ui-prefs.json"), "utf8"));
  assert.equal(prefsA.appPrefs.fontSize, "larger");
  assert.equal(prefsB.appPrefs.fontSize, "smaller");

  const registry = JSON.parse(await readFile(join(userDataDir, "vaults.json"), "utf8"));
  assert.equal(registry.currentPath, resolve(vaultB));
  assert.deepEqual(registry.recentPaths, [resolve(vaultB), resolve(vaultA)]);

  const stderrText = stderrChunks.join("");
  assert.equal(
    /Unable to move the cache/i.test(stderrText),
    false,
    `Unexpected Chromium cache lock error: ${stderrText}`,
  );

  await secondApp.close();
  activeApp = undefined;
  console.log("smoke-vault-switch OK");
} finally {
  if (activeApp) {
    await activeApp.close().catch(() => {});
  }
  if (server) {
    await new Promise((r) => server.close(r));
  }
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
