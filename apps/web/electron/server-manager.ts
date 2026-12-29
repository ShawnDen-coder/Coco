import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

const DEFAULT_HEALTH_TIMEOUT_MS = 30_000;
const DEFAULT_HEALTH_INTERVAL_MS = 150;
const DEFAULT_STOP_TIMEOUT_MS = 15_000;
const MAX_STDERR_LINES = 25;
const MAX_PORT_ATTEMPTS = 10;

export interface ServerLaunchSpec {
  command: string;
  args: string[];
  cwd: string;
}

export interface ServerHandle {
  readonly url: string;
  readonly managed: boolean;
  stop(): Promise<void>;
}

export interface ResolveServerLaunchOptions {
  serverDir: string;
  nodeBin?: string;
}

export interface StartServerOptions {
  serverDir: string;
  webDistDir?: string;
  dataDir?: string;
  port?: number;
  host?: string;
  env?: NodeJS.ProcessEnv;
  healthTimeoutMs?: number;
  stopTimeoutMs?: number;
  onLog?: (stream: "stdout" | "stderr", line: string) => void;
}

export interface WaitForHealthOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}

export function normalizeServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Server URL must not be empty.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid server URL: "${trimmed}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported server URL protocol "${parsed.protocol}". Use http or https.`);
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function resolveRemoteServerUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.COCO_SERVER_URL?.trim();
  if (!raw) return null;
  return normalizeServerUrl(raw);
}

export function isPortFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolveFree) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolveFree(false));
    server.listen(port, host, () => {
      server.close(() => resolveFree(true));
    });
  });
}

function allocateEphemeralPort(host: string): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate an ephemeral loopback port.")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolvePort(port);
      });
    });
  });
}

export async function findFreePort(host = "127.0.0.1"): Promise<number> {
  // On Windows, binding 127.0.0.1 can succeed even when another process holds 0.0.0.0:<port>.
  // Verify the allocated port is also unbound on 0.0.0.0 when targeting loopback.
  for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt += 1) {
    const port = await allocateEphemeralPort(host);
    if (host !== "127.0.0.1" || (await isPortFree(port, "0.0.0.0"))) {
      return port;
    }
  }
  return allocateEphemeralPort(host);
}

function probeHealth(urlString: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolveOk) => {
    let parsed: URL;
    try {
      parsed = new URL(urlString);
    } catch {
      resolveOk(false);
      return;
    }
    const requester = parsed.protocol === "https:" ? httpsRequest : httpRequest;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolveOk(ok);
    };

    const req = requester(
      parsed,
      {
        method: "GET",
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        const statusCode = res.statusCode ?? 0;
        finish(statusCode >= 200 && statusCode < 300);
      },
    );
    req.once("timeout", () => {
      req.destroy();
      finish(false);
    });
    req.once("error", () => finish(false));
    req.end();
  });
}

export function isServerHealthy(baseUrl: string, timeoutMs = 1_500): Promise<boolean> {
  return probeHealth(`${baseUrl}/healthz`, timeoutMs);
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolveDelay, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolveDelay();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForServerHealth(
  baseUrl: string,
  options: WaitForHealthOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error("Server startup aborted.");
    }
    if (await isServerHealthy(baseUrl, Math.min(2_000, Math.max(250, deadline - Date.now())))) {
      return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await delay(Math.min(intervalMs, remaining), options.signal);
  }

  throw new Error(`Timed out waiting for Coco server at ${baseUrl}/healthz after ${timeoutMs}ms.`);
}

export function resolveServerLaunchSpec(options: ResolveServerLaunchOptions): ServerLaunchSpec {
  const cwd = resolve(options.serverDir);
  const command = options.nodeBin?.trim() || "node";
  const builtEntry = join(cwd, "dist", "index.js");
  if (existsSync(builtEntry)) {
    return { command, args: [builtEntry], cwd };
  }

  const sourceEntry = join(cwd, "src", "index.ts");
  if (existsSync(sourceEntry)) {
    return { command, args: ["--import", "tsx", sourceEntry], cwd };
  }

  throw new Error(`Could not find @coco/server entry under ${cwd} (expected dist/index.js).`);
}

function appendLines(
  stream: NodeJS.ReadableStream | null,
  kind: "stdout" | "stderr",
  buffer: string[],
  onLog?: (stream: "stdout" | "stderr", line: string) => void,
): void {
  if (!stream) return;
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line) continue;
      if (kind === "stderr") {
        buffer.push(line);
        if (buffer.length > MAX_STDERR_LINES) {
          buffer.shift();
        }
      }
      onLog?.(kind, line);
    }
  });
  stream.on("end", () => {
    if (!pending) return;
    if (kind === "stderr") {
      buffer.push(pending);
      if (buffer.length > MAX_STDERR_LINES) {
        buffer.shift();
      }
    }
    onLog?.(kind, pending);
  });
}

function stopChildProcess(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.killed) {
    return Promise.resolve();
  }

  return new Promise((resolveStop) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolveStop();
    };

    const forceTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Process already exited.
      }
      finish();
    }, timeoutMs);
    forceTimer.unref?.();

    child.once("exit", finish);
    child.once("error", finish);

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

export async function startOrConnectServer(options: StartServerOptions): Promise<ServerHandle> {
  const env = options.env ?? process.env;
  const remoteUrl = resolveRemoteServerUrl(env);
  if (remoteUrl) {
    await waitForServerHealth(remoteUrl, {
      timeoutMs: options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS,
    });
    return {
      url: remoteUrl,
      managed: false,
      stop: async () => {},
    };
  }

  const host = options.host ?? "127.0.0.1";
  const envPort = env.COCO_SERVER_PORT?.trim() || env.PORT?.trim();
  const parsedEnvPort = envPort ? Number(envPort) : Number.NaN;
  const port =
    options.port ??
    (Number.isInteger(parsedEnvPort) && parsedEnvPort > 0
      ? parsedEnvPort
      : await findFreePort(host));
  const url = `http://${host}:${port}`;
  const spec = resolveServerLaunchSpec({
    serverDir: options.serverDir,
    nodeBin: env.COCO_NODE_BIN,
  });

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    PORT: String(port),
    // Keep desktop local mode loopback-only unless the user explicitly configures auth.
    AUTH_MODE: env.AUTH_MODE || "local",
    NODE_ENV: env.NODE_ENV || (env.COCO_ACCESS_TOKEN ? "production" : "development"),
  };
  if (options.dataDir) {
    childEnv.DATA_DIR = resolve(options.dataDir);
  }
  if (options.webDistDir) {
    childEnv.WEB_DIST_DIR = resolve(options.webDistDir);
  }

  const stderrLines: string[] = [];
  const child = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  appendLines(child.stdout, "stdout", stderrLines, options.onLog);
  appendLines(child.stderr, "stderr", stderrLines, options.onLog);

  const abortController = new AbortController();
  const exitFailure = new Promise<never>((_resolve, reject) => {
    child.once("error", (err) => {
      abortController.abort(err);
      reject(new Error(`Failed to spawn Coco server (${spec.command}): ${err.message}`));
    });
    child.once("exit", (code, signal) => {
      const detail = stderrLines.length > 0 ? `\n${stderrLines.join("\n")}` : "";
      const err = new Error(
        `Coco server exited before becoming healthy (code=${code ?? "null"}, signal=${signal ?? "null"}).${detail}`,
      );
      abortController.abort(err);
      reject(err);
    });
  });

  let stopPromise: Promise<void> | undefined;
  const stop = () => {
    if (!stopPromise) {
      stopPromise = stopChildProcess(child, options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
    }
    return stopPromise;
  };

  try {
    await Promise.race([
      waitForServerHealth(url, {
        timeoutMs: options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS,
        signal: abortController.signal,
      }),
      exitFailure,
    ]);
  } catch (err) {
    await stop();
    throw err;
  }

  // Prevent unhandled rejection once startup has already succeeded.
  void exitFailure.catch(() => {});

  return {
    url,
    managed: true,
    stop,
  };
}
