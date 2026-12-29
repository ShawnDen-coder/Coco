import { spawn, spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(__dirname, "..");
const SERVER_DIR = resolve(WEB_ROOT, "..", "server");
const DEFAULT_SERVER_PORT = 3000;
const DEFAULT_RENDERER_PORT = 5173;
const READY_TIMEOUT_MS = 30_000;

const TSC_BIN = join(WEB_ROOT, "node_modules", "typescript", "bin", "tsc");
const VITE_BIN = join(WEB_ROOT, "node_modules", "vite", "bin", "vite.js");
const TSX_BIN = join(SERVER_DIR, "node_modules", "tsx", "dist", "cli.mjs");
const ELECTRON_BIN = require(require.resolve("electron", { paths: [WEB_ROOT] }));

function fetchLocal(urlString, timeoutMs = 1_500) {
  return new Promise((resolveRes) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch {
      resolveRes(null);
      return;
    }
    const requester = parsed.protocol === "https:" ? httpsRequest : httpRequest;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolveRes(value);
    };
    const req = requester(parsed, { method: "GET", timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        finish({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.once("timeout", () => {
      req.destroy();
      finish(null);
    });
    req.once("error", () => finish(null));
    req.end();
  });
}

async function isReachable(url) {
  const res = await fetchLocal(url);
  return Boolean(res && res.statusCode >= 200 && res.statusCode < 300);
}

async function isCocoHealthy(baseUrl) {
  const res = await fetchLocal(`${baseUrl}/healthz`);
  if (!res || res.statusCode < 200 || res.statusCode >= 300) return false;
  try {
    const parsed = JSON.parse(res.body);
    return parsed?.ok === true && typeof parsed?.status === "string";
  } catch {
    return false;
  }
}

function isPortFree(port, host) {
  return new Promise((resolveFree) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolveFree(false));
    server.listen(port, host, () => {
      server.close(() => resolveFree(true));
    });
  });
}

async function findFreeLoopbackPort() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const port = await new Promise((resolvePort, reject) => {
      const server = createServer();
      server.unref();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const candidate = addr && typeof addr !== "string" ? addr.port : 0;
        server.close(() => resolvePort(candidate));
      });
    });
    if (port > 0 && (await isPortFree(port, "0.0.0.0"))) return port;
  }
  throw new Error("Failed to find an available loopback port.");
}

async function waitForCheck(checkFn, label, child, timeoutMs = READY_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(
        `${label} exited early (code=${child.exitCode ?? "null"}, signal=${child.signalCode ?? "null"})`,
      );
    }
    if (await checkFn()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    // Kill the full process tree so tsx watch grandchildren never remain orphaned on Windows.
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore if already exited.
  }
}

async function runNode(args, cwd) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, args, {
      cwd,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", rejectRun);
    child.once("exit", (code) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error(`node ${args.join(" ")} exited with code ${code}`));
    });
  });
}

async function resolveDevServer() {
  const explicitUrl = process.env.COCO_SERVER_URL?.trim();
  if (explicitUrl) {
    const normalized = explicitUrl.replace(/\/+$/, "");
    if (!(await isReachable(`${normalized}/healthz`))) {
      throw new Error(`Configured COCO_SERVER_URL is unreachable: ${normalized}/healthz`);
    }
    return { url: normalized, spawnPort: null };
  }

  const preferredPort = Number(process.env.COCO_SERVER_PORT?.trim()) || DEFAULT_SERVER_PORT;
  const preferredUrl = `http://127.0.0.1:${preferredPort}`;
  const [loopbackFree, wildcardFree] = await Promise.all([
    isPortFree(preferredPort, "127.0.0.1"),
    isPortFree(preferredPort, "0.0.0.0"),
  ]);

  if (loopbackFree && wildcardFree) {
    return { url: preferredUrl, spawnPort: preferredPort };
  }

  // Only reuse a running server when wildcard 0.0.0.0 is free (avoids Windows dual-bind collisions
  // with unrelated apps listening on 0.0.0.0:<port>).
  if (!loopbackFree && wildcardFree && (await isCocoHealthy(preferredUrl))) {
    return { url: preferredUrl, spawnPort: null };
  }

  const fallbackPort = await findFreeLoopbackPort();
  console.log(
    `[dev:electron] port ${preferredPort} is in use by another process; using http://127.0.0.1:${fallbackPort}`,
  );
  return { url: `http://127.0.0.1:${fallbackPort}`, spawnPort: fallbackPort };
}

async function resolveDevRenderer() {
  const explicitUrl = process.env.COCO_RENDERER_URL?.trim();
  if (explicitUrl) {
    const normalized = explicitUrl.replace(/\/+$/, "");
    const parsed = new URL(normalized);
    return {
      url: normalized,
      host: parsed.hostname,
      port: Number(parsed.port) || DEFAULT_RENDERER_PORT,
      reuse: await isReachable(normalized),
    };
  }

  const preferredPort = Number(process.env.COCO_RENDERER_PORT?.trim()) || DEFAULT_RENDERER_PORT;
  const preferredUrl = `http://127.0.0.1:${preferredPort}`;
  if (await isPortFree(preferredPort, "127.0.0.1")) {
    return { url: preferredUrl, host: "127.0.0.1", port: preferredPort, reuse: false };
  }

  const fallbackPort = await findFreeLoopbackPort();
  console.log(
    `[dev:electron] renderer port ${preferredPort} is in use; starting Vite on http://127.0.0.1:${fallbackPort}`,
  );
  return {
    url: `http://127.0.0.1:${fallbackPort}`,
    host: "127.0.0.1",
    port: fallbackPort,
    reuse: false,
  };
}

async function main() {
  const children = [];
  let shuttingDown = false;
  const cleanup = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) stopChild(child);
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  try {
    // 1. Compile Electron main + preload scripts.
    await runNode([TSC_BIN, "-p", "tsconfig.electron.json"], WEB_ROOT);

    // 2. Reuse a healthy Coco server or spawn @coco/server dev on an unambiguous free port.
    const serverPlan = await resolveDevServer();
    if (serverPlan.spawnPort !== null) {
      console.log(`[dev:electron] starting @coco/server at ${serverPlan.url}...`);
      const serverChild = spawn(process.execPath, [TSX_BIN, "watch", "src/index.ts"], {
        cwd: SERVER_DIR,
        env: {
          ...process.env,
          PORT: String(serverPlan.spawnPort),
        },
        stdio: "inherit",
        windowsHide: true,
      });
      children.push(serverChild);
      await waitForCheck(
        () => isCocoHealthy(serverPlan.url),
        `@coco/server at ${serverPlan.url}/healthz`,
        serverChild,
      );
    } else {
      console.log(`[dev:electron] reusing running @coco/server at ${serverPlan.url}`);
    }

    // 3. Start Vite dev server pointing its /api proxy at the selected server URL.
    const rendererPlan = await resolveDevRenderer();
    if (!rendererPlan.reuse) {
      console.log(`[dev:electron] starting Vite at ${rendererPlan.url}...`);
      const viteChild = spawn(
        process.execPath,
        [
          VITE_BIN,
          "--host",
          rendererPlan.host,
          "--port",
          String(rendererPlan.port),
          "--strictPort",
        ],
        {
          cwd: WEB_ROOT,
          env: {
            ...process.env,
            COCO_API_TARGET: serverPlan.url,
          },
          stdio: "inherit",
          windowsHide: true,
        },
      );
      children.push(viteChild);
      await waitForCheck(
        () => isReachable(rendererPlan.url),
        `Vite dev server at ${rendererPlan.url}`,
        viteChild,
      );
    } else {
      console.log(`[dev:electron] reusing running Vite at ${rendererPlan.url}`);
    }

    // 4. Launch Electron directly (no shell wrapper) pointed at Vite + server URL.
    console.log("[dev:electron] launching Electron...");
    const electronChild = spawn(ELECTRON_BIN, [join(WEB_ROOT, "dist-electron", "main.js")], {
      cwd: WEB_ROOT,
      env: {
        ...process.env,
        COCO_RENDERER_URL: rendererPlan.url,
        COCO_SERVER_URL: serverPlan.url,
      },
      stdio: "inherit",
      windowsHide: false,
    });
    children.push(electronChild);

    const exitCode = await new Promise((resolveExit) => {
      electronChild.once("exit", (code) => resolveExit(code ?? 0));
      electronChild.once("error", () => resolveExit(1));
    });
    cleanup();
    process.exit(exitCode);
  } catch (err) {
    console.error("[dev:electron]", err instanceof Error ? err.message : err);
    cleanup();
    process.exit(1);
  }
}

void main();
