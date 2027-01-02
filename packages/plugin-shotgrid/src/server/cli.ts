import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { StepExecutionResult } from "@coco/plugin-sdk/runtime";
import { PLUGIN_NAME } from "../contract.js";

export interface CliOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  stdin?: string;
  stateDir?: string;
}
export interface CliResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  spawnError?: string;
  timedOut?: boolean;
  aborted?: boolean;
}
export type RunCli = (args: string[], options: CliOptions) => Promise<CliResult>;
export interface Envelope<T = Record<string, unknown>> {
  ok: boolean;
  data: T;
  meta?: {
    outcome?: string;
    writeAttempted?: boolean;
    nextOffset?: number | null;
    hasMore?: boolean | null;
  };
  error?: { code?: string; message?: string; recovery?: { command?: unknown[] } };
}

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

const SAFE_ENV_KEYS = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TMP",
  "TMPDIR",
  "TEMP",
  "LANG",
  "LC_ALL",
  "NO_COLOR",
];

function buildIsolatedEnv(baseEnv = process.env) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    if (baseEnv[key] !== undefined) env[key] = baseEnv[key];
  }
  for (const [key, value] of Object.entries(baseEnv)) {
    if (/^SHOTGRID_/i.test(key) && value !== undefined) {
      env[key.toUpperCase()] = value;
    }
  }
  return env;
}

export function isReadOnly(env: NodeJS.ProcessEnv) {
  return /^(1|true|yes|on)$/i.test(env.SHOTGRID_READ_ONLY?.trim() ?? "");
}

export function redactSecrets(text: unknown, env = process.env) {
  let out = String(text ?? "");
  for (const [key, value] of Object.entries(env)) {
    if (value && /SHOTGRID.*(KEY|TOKEN|SECRET|PASS)/i.test(key)) {
      out = out.replaceAll(value, "[REDACTED]");
    }
  }
  return out;
}

export function redactDeep<T>(value: T, env?: NodeJS.ProcessEnv): T;
export function redactDeep(value: unknown, env = process.env): unknown {
  const seen = new WeakSet();
  function visit(value: unknown): unknown {
    if (typeof value === "string") return redactSecrets(value, env);
    if (!value || typeof value !== "object") return value;
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    if (Array.isArray(value)) return value.map((item) => visit(item));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = visit(v);
    }
    return out;
  }
  return visit(value);
}

export function resolveShotGridCommand(env = process.env, stateDir?: string) {
  const override = env.SHOTGRID_BIN?.trim();
  if (override) {
    return { command: override, prefixArgs: [] };
  }
  if (stateDir) {
    const managedEntry = join(
      stateDir,
      "tools",
      "shotgrid-cli",
      "node_modules",
      "shotgrid-cli",
      "dist",
      "main.js",
    );
    if (existsSync(managedEntry)) {
      return { command: process.execPath, prefixArgs: [managedEntry] };
    }
  }
  if (process.platform === "win32") {
    const appData = env.APPDATA || "";
    const shimScript = join(appData, "npm", "node_modules", "shotgrid-cli", "dist", "main.js");
    if (appData && existsSync(shimScript)) {
      return { command: process.execPath, prefixArgs: [shimScript] };
    }
  }
  return { command: "shotgrid", prefixArgs: [] };
}

export function defaultRunCli(args: string[], options: CliOptions = {}): Promise<CliResult> {
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = options.signal;
  const { command, prefixArgs } = resolveShotGridCommand(env, options.stateDir);

  if (signal?.aborted) {
    return Promise.resolve({
      exitCode: null,
      stdout: "",
      stderr: "CLI aborted before start",
      aborted: true,
    });
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const killChild = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    };

    const onAbort = () => {
      killChild();
      finish({
        exitCode: 7,
        stdout,
        stderr: `${stderr}\nCLI aborted by caller signal`.trim(),
        aborted: true,
      });
    };

    const finish = (result: CliResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      resolve(result);
    };

    const childEnv = buildIsolatedEnv(env);
    // Electron is the Node runtime for the Windows npm shim, not a second app.
    if (process.versions.electron && command === process.execPath && prefixArgs.length) {
      childEnv.ELECTRON_RUN_AS_NODE = "1";
    }
    const child = spawn(command, [...prefixArgs, ...args], {
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      killChild();
      finish({
        exitCode: 7,
        stdout,
        stderr: `${stderr}\nCLI timed out after ${timeoutMs}ms`.trim(),
        timedOut: true,
      });
    }, timeoutMs);
    timer.unref?.();
    signal?.addEventListener?.("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdoutBytes += Buffer.byteLength(chunk, "utf8");
      if (stdoutBytes <= MAX_OUTPUT_BYTES) stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderrBytes += Buffer.byteLength(chunk, "utf8");
      if (stderrBytes <= MAX_OUTPUT_BYTES) stderr += chunk;
    });

    child.once("error", (err) => {
      finish({
        exitCode: null,
        stdout,
        stderr: err.message,
        spawnError: err.message,
      });
    });

    child.once("close", (code) => {
      finish({ exitCode: code, stdout, stderr });
    });

    // A CLI rejecting input early may close stdin before the payload drains.
    child.stdin.on("error", () => {});
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin, "utf8");
    }
    child.stdin.end();
  });
}

export function parseEnvelope<T = Record<string, unknown>>(raw: string): Envelope<T> | null {
  if (!raw?.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (!("ok" in parsed) && "error" in parsed) return { ...parsed, ok: false } as Envelope<T>;
    if (!("ok" in parsed) || typeof parsed.ok !== "boolean") return null;
    return parsed as Envelope<T>;
  } catch {
    return null;
  }
}

export function classifyError(
  result: CliResult,
  isWrite: boolean,
  secretEnv = process.env,
): StepExecutionResult<never> {
  const envelope = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
  const code = envelope?.error?.code;
  const rawMessage =
    envelope?.error?.message ||
    result.spawnError ||
    result.stderr?.trim() ||
    `shotgrid CLI 退出异常 (code=${result.exitCode ?? "null"})`;
  const message = redactSecrets(rawMessage, secretEnv);

  if (
    isWrite &&
    (result.exitCode === 7 ||
      result.timedOut ||
      result.aborted ||
      code === "WRITE_OUTCOME_UNKNOWN" ||
      envelope?.meta?.outcome === "unknown" ||
      (!result.spawnError &&
        (!envelope ||
          result.exitCode === null ||
          result.exitCode === 0 ||
          result.exitCode === 130) &&
        envelope?.meta?.writeAttempted !== false))
  ) {
    const rawRecovery = envelope?.error?.recovery;
    const recoveryCommand = Array.isArray(rawRecovery?.command)
      ? redactDeep(
          rawRecovery.command.filter((part) => typeof part === "string"),
          secretEnv,
        )
      : undefined;
    return {
      outcome: "unknown",
      errorMessage: message,
      recoveryHint: `写入结果不确定（exit ${result.exitCode ?? "unknown"}）。请先使用 find/get 只读核实记录，切勿盲目重试。`,
      details: {
        code: code ?? "WRITE_OUTCOME_UNKNOWN",
        exitCode: result.exitCode,
        ...(recoveryCommand?.length ? { recovery: { command: recoveryCommand } } : {}),
        uiHint: {
          view: "recovery",
          pinned: true,
          system: PLUGIN_NAME,
          ...(recoveryCommand?.length ? { recoveryCommand } : {}),
        },
      },
    };
  }

  return {
    outcome: "rejected",
    errorMessage: message,
    details: {
      code: code ?? "CLI_ERROR",
      exitCode: result.exitCode,
      ...(code === "AUTH_REQUIRED"
        ? {
            uiHint: {
              view: "auth",
              pinned: true,
              title: "ShotGrid 需要登录",
              system: PLUGIN_NAME,
            },
          }
        : {}),
    },
  };
}
