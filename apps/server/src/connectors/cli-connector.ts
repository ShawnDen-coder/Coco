import { execFile } from "node:child_process";
import {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  DEFAULT_MAX_READ_RETRIES,
  MB,
  SECOND_MS,
} from "../constants.js";
import { evaluateRunPolicy, type RunPolicy } from "../domain/plugin-manifest.js";
import { ConnectorError } from "../errors.js";
import type { CredentialMode } from "../types/primitives.js";
import type { ConnectorCallContext, ConnectorDescriptor } from "./types.js";

const DEFAULT_MAX_OUTPUT_BYTES = 4 * MB;
const DEFAULT_UNKNOWN_EXIT_CODES = [7] as const;

const SAFE_RUNTIME_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "TMP",
  "TMPDIR",
  "TEMP",
  "LANG",
  "LC_ALL",
  "NO_COLOR",
]);

export interface CliConnectorConfig {
  system: string;
  executable: string;
  credentialMode: CredentialMode;
  credentialEnvName: string;
  supportedScopes: string[];
  allowedSubcommands?: readonly string[];
  policy?: RunPolicy;
  maxConcurrency?: number;
  rateLimitPerMinute?: number;
  requestTimeoutMs?: number;
  maxOutputBytes?: number;
  unknownExitCodes?: readonly number[];
  baseEnv?: Record<string, string | undefined>;
  classifyExitCode?: (
    code: number,
    stderr: string,
    isWrite: boolean,
  ) => ConnectorError["kind"] | undefined;
}

export interface CliConnector {
  readonly descriptor: ConnectorDescriptor;
  runReadJson<T = unknown>(ctx: ConnectorCallContext, args: readonly string[]): Promise<T>;
  runWriteJson<T = unknown>(ctx: ConnectorCallContext, args: readonly string[]): Promise<T>;
  commands<T = unknown>(ctx: ConnectorCallContext): Promise<T>;
  inspect<T = unknown>(ctx: ConnectorCallContext, args?: readonly string[]): Promise<T>;
  dryRunDiff<T = unknown>(ctx: ConnectorCallContext, args: readonly string[]): Promise<T>;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  killed: boolean;
  spawnError?: NodeJS.ErrnoException;
}

/**
 * Redacts the active credential value from any stdout/stderr snippet before it
 * reaches error messages, logs, audit rows, or LLM tool outputs.
 */
export function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.replaceAll(secret, "[REDACTED]");
}

/**
 * Builds an isolated environment for CLI subprocesses: copies only basic OS
 * runtime keys and injects the scoped connector credential via `credentialEnvName`.
 * Parent secrets (`COCO_ACCESS_TOKEN`, LLM provider keys, unrelated tokens) never leak.
 */
export function buildSanitizedChildEnv(
  credentialEnvName: string,
  credentialValue: string,
  sourceEnv: Record<string, string | undefined> = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of Object.keys(sourceEnv)) {
    if (SAFE_RUNTIME_ENV_KEYS.has(key.toUpperCase()) && sourceEnv[key] !== undefined) {
      env[key] = sourceEnv[key];
    }
  }
  if (credentialEnvName && credentialValue) {
    env[credentialEnvName] = credentialValue;
  }
  return env;
}

function validateArgs(
  system: string,
  args: readonly string[],
  allowedSubcommands?: readonly string[],
) {
  for (const arg of args) {
    if (typeof arg !== "string" || arg.includes("\0")) {
      throw new ConnectorError(
        "client_error",
        system,
        "CLI arguments must be strings without NUL bytes",
      );
    }
  }
  if (allowedSubcommands && allowedSubcommands.length > 0) {
    const subcommand = args[0];
    if (!subcommand || !allowedSubcommands.includes(subcommand)) {
      throw new ConnectorError(
        "client_error",
        system,
        `Subcommand "${subcommand ?? ""}" is not allowlisted for connector "${system}"`,
      );
    }
  }
}

function execFileNoShell(
  executable: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    signal: AbortSignal;
    timeoutMs: number;
    maxOutputBytes: number;
  },
): Promise<ExecResult> {
  return new Promise((resolveExec) => {
    execFile(
      executable,
      [...args],
      {
        shell: false,
        env: options.env,
        signal: options.signal,
        timeout: options.timeoutMs,
        maxBuffer: options.maxOutputBytes,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolveExec({ stdout, stderr, exitCode: 0, killed: false });
          return;
        }
        const execErr = err as NodeJS.ErrnoException & {
          code?: number | string;
          killed?: boolean;
        };
        const numericCode = typeof execErr.code === "number" ? execErr.code : null;
        resolveExec({
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
          exitCode: numericCode,
          killed: Boolean(execErr.killed) || options.signal.aborted,
          spawnError: typeof execErr.code === "string" ? execErr : undefined,
        });
      },
    );
  });
}

/**
 * Generic L1 adapter for Agent-friendly external CLIs (e.g. tools supporting
 * `commands --json`, `inspect --json`, `--dry-run --diff`, and exit code `7`
 * for ambiguous post-dispatch write outcomes).
 *
 * Designed to run inside `ConnectorRegistry.runRead` / `runWrite` so bulkhead
 * limits, retries (read-only), timeouts, and circuit breakers apply uniformly.
 */
export function createCliConnector(config: CliConnectorConfig): CliConnector {
  const timeoutMs = config.requestTimeoutMs ?? 30 * SECOND_MS;
  const maxOutputBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const unknownExitCodes = new Set(config.unknownExitCodes ?? DEFAULT_UNKNOWN_EXIT_CODES);

  const descriptor: ConnectorDescriptor = {
    system: config.system,
    credentialMode: config.credentialMode,
    supportedScopes: config.supportedScopes,
    maxConcurrency: config.maxConcurrency ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
    rateLimitPerMinute: config.rateLimitPerMinute ?? 60,
    requestTimeoutMs: timeoutMs,
  };

  const assertAllowed = (args: readonly string[]) => {
    const policyCheck = evaluateRunPolicy(
      { kind: "command", executable: config.executable },
      config.policy,
    );
    if (!policyCheck.allowed) {
      throw new ConnectorError(
        "client_error",
        config.system,
        policyCheck.reason ?? `Command "${config.executable}" denied by host policy`,
      );
    }
    validateArgs(config.system, args, config.allowedSubcommands);
  };

  const invokeJson = async <T>(
    ctx: ConnectorCallContext,
    args: readonly string[],
    isWrite: boolean,
  ): Promise<T> => {
    assertAllowed(args);
    const env = buildSanitizedChildEnv(
      config.credentialEnvName,
      ctx.credentialValue,
      config.baseEnv ?? process.env,
    );

    const res = await execFileNoShell(config.executable, args, {
      env,
      signal: ctx.signal,
      timeoutMs,
      maxOutputBytes,
    });

    const safeStderr = redactSecret(res.stderr.trim(), ctx.credentialValue).slice(0, 500);

    if (res.spawnError) {
      // Binary not found / not executable before dispatch: safe to classify as unavailable.
      if (res.spawnError.code === "ENOENT" || res.spawnError.code === "EACCES") {
        throw new ConnectorError(
          "unavailable",
          config.system,
          `CLI executable "${config.executable}" unavailable (${res.spawnError.code})`,
          { cause: res.spawnError },
        );
      }
      throw new ConnectorError(
        isWrite ? "unknown_outcome" : "transient",
        config.system,
        `CLI execution error (${res.spawnError.code}): ${redactSecret(res.spawnError.message, ctx.credentialValue)}`,
        { cause: res.spawnError },
      );
    }

    if (res.killed) {
      throw new ConnectorError(
        isWrite ? "unknown_outcome" : "timeout",
        config.system,
        safeStderr || `CLI command timed out or was aborted`,
      );
    }

    if (res.exitCode !== 0) {
      const customKind =
        res.exitCode !== null
          ? config.classifyExitCode?.(res.exitCode, safeStderr, isWrite)
          : undefined;
      if (customKind) {
        throw new ConnectorError(
          customKind,
          config.system,
          safeStderr || `CLI exited with code ${res.exitCode}`,
        );
      }
      if (res.exitCode !== null && unknownExitCodes.has(res.exitCode)) {
        throw new ConnectorError(
          "unknown_outcome",
          config.system,
          safeStderr || `CLI exited with ambiguous outcome code ${res.exitCode}`,
        );
      }
      throw new ConnectorError(
        isWrite && res.exitCode === null ? "unknown_outcome" : "client_error",
        config.system,
        safeStderr || `CLI exited with code ${res.exitCode ?? "unknown"}`,
      );
    }

    try {
      return JSON.parse(res.stdout) as T;
    } catch (err) {
      throw new ConnectorError(
        isWrite ? "unknown_outcome" : "transient",
        config.system,
        `CLI returned invalid JSON: ${redactSecret(err instanceof Error ? err.message : String(err), ctx.credentialValue)}`,
        { cause: err },
      );
    }
  };

  return {
    descriptor,
    runReadJson: (ctx, args) => invokeJson(ctx, args, false),
    runWriteJson: (ctx, args) => invokeJson(ctx, args, true),
    commands: (ctx) => invokeJson(ctx, ["commands", "--json"], false),
    inspect: (ctx, args = []) => invokeJson(ctx, ["inspect", ...args, "--json"], false),
    dryRunDiff: (ctx, args) => invokeJson(ctx, [...args, "--dry-run", "--diff", "--json"], false),
  };
}

export const CLI_DEFAULT_RETRY_HINT = {
  maxReadRetries: DEFAULT_MAX_READ_RETRIES,
  baseBackoffMs: DEFAULT_BASE_BACKOFF_MS,
} as const;
