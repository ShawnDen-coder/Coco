import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_NAME } from "../contract.js";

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
  const env = {};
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

export function isReadOnly(env) {
  return /^(1|true|yes|on)$/i.test(env.SHOTGRID_READ_ONLY?.trim() ?? "");
}

export function redactSecrets(text, env = process.env) {
  let out = String(text ?? "");
  for (const [key, value] of Object.entries(env)) {
    if (value && /SHOTGRID.*(KEY|TOKEN|SECRET|PASS)/i.test(key)) {
      out = out.replaceAll(value, "[REDACTED]");
    }
  }
  return out;
}

export function redactDeep(value, env = process.env, seen = new WeakSet()) {
  if (typeof value === "string") return redactSecrets(value, env);
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, env, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = redactDeep(v, env, seen);
  }
  return out;
}

function resolveShotGridCommand(env = process.env) {
  const override = env.SHOTGRID_BIN?.trim();
  if (override) {
    return { command: override, prefixArgs: [] };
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

export function defaultRunCli(args, options = {}) {
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = options.signal;
  const { command, prefixArgs } = resolveShotGridCommand(env);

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

    const finish = (result) => {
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

export function parseEnvelope(raw) {
  if (!raw?.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function classifyError(result, isWrite, secretEnv = process.env) {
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
