// Contract conformance fixture only. Delivered plugins own their CLI adapters.
import { spawn } from "node:child_process";
import type { ConnectorCallContext, ConnectorDescriptor } from "../../../src/connectors/types.js";
import {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  DEFAULT_MAX_READ_RETRIES,
  MB,
  SECOND_MS,
} from "../../../src/constants.js";
import { type AuditLogger, scrubSecretValues } from "../../../src/domain/audit.js";
import { evaluateRunPolicy, type RunPolicy } from "../../../src/domain/plugin-manifest.js";
import { ConnectorError } from "../../../src/errors.js";
import type { CredentialMode } from "../../../src/types/primitives.js";

const DEFAULT_MAX_OUTPUT_BYTES = 4 * MB;
const DEFAULT_MAX_STDIN_BYTES = MB;
const DEFAULT_MAX_STDIN_DEPTH = 32;
const DEFAULT_MAX_STDIN_VALUES = 10_000;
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

export interface CliJsonCallOptions {
  /** JSON payload piped via stdin (`-f -`) instead of passing user data through argv. */
  stdinJson?: unknown;
  /** Execution mode label recorded in audit logs (`discover | validate | dryRun | diff | execute`). */
  mode?: "discover" | "validate" | "dryRun" | "diff" | "execute";
  /** Optional command path label (e.g. `"find"`, `"update"`, `"auth status"`). */
  commandPath?: string;
  /** Append `--no-input` if not already present (defaults to config.forceNoInput ?? true). */
  noInput?: boolean;
  /** Append `--read-only` on read invocations if not already present. */
  readOnly?: boolean;
  /** Optional correlation metadata attached to audit rows. */
  actorId?: string;
  ownerActorId?: string;
  grantId?: string;
  sessionId?: string;
  toolCallId?: string;
  changesetId?: string;
  approvalId?: string;
}

export interface CliConnectorConfig {
  system: string;
  executable: string;
  cliVersion?: string;
  credentialMode: CredentialMode;
  credentialEnvName: string;
  supportedScopes: string[];
  allowedSubcommands?: readonly string[];
  policy?: RunPolicy;
  maxConcurrency?: number;
  rateLimitPerMinute?: number;
  requestTimeoutMs?: number;
  maxOutputBytes?: number;
  maxStdinBytes?: number;
  unknownExitCodes?: readonly number[];
  /** Inject `--no-input` automatically for Agent-friendly CLIs (default false to keep legacy tests untouched unless opted in). */
  forceNoInput?: boolean;
  /** Inject `--read-only` automatically on read calls (default false unless opted in). */
  enforceReadOnlyOnReads?: boolean;
  /** Optional audit logger invoked automatically around every CLI subprocess call. */
  audit?: AuditLogger;
  baseEnv?: Record<string, string | undefined>;
  classifyExitCode?: (
    code: number,
    stderr: string,
    isWrite: boolean,
  ) => ConnectorError["kind"] | undefined;
}

export interface CliConnector {
  readonly descriptor: ConnectorDescriptor;
  runReadJson<T = unknown>(
    ctx: ConnectorCallContext,
    args: readonly string[],
    options?: CliJsonCallOptions,
  ): Promise<T>;
  runWriteJson<T = unknown>(
    ctx: ConnectorCallContext,
    args: readonly string[],
    options?: CliJsonCallOptions,
  ): Promise<T>;
  commands<T = unknown>(ctx: ConnectorCallContext): Promise<T>;
  inspect<T = unknown>(ctx: ConnectorCallContext, args?: readonly string[]): Promise<T>;
  dryRunDiff<T = unknown>(ctx: ConnectorCallContext, args: readonly string[]): Promise<T>;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  killed: boolean;
  durationMs: number;
  spawnError?: NodeJS.ErrnoException;
}

/**
 * Redacts the active credential value plus common Bearer/URL/token patterns from any
 * stdout/stderr snippet before it reaches error messages, logs, audit rows, or LLM outputs.
 */
export function redactSecret(text: string, secret: string): string {
  return scrubSecretValues(text, secret ? [secret] : []);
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

/**
 * Validates and serializes structured JSON payloads destined for CLI stdin (`-f -`),
 * enforcing the Agent-CLI Contract v1 limits (1 MiB, depth 32, 10,000 values).
 */
export function serializeBoundedStdinJson(
  system: string,
  payload: unknown,
  maxBytes = DEFAULT_MAX_STDIN_BYTES,
): string {
  let valueCount = 0;
  const walk = (node: unknown, depth: number) => {
    if (depth > DEFAULT_MAX_STDIN_DEPTH) {
      throw new ConnectorError(
        "client_error",
        system,
        `CLI stdin JSON exceeds max nesting depth (${DEFAULT_MAX_STDIN_DEPTH})`,
      );
    }
    valueCount += 1;
    if (valueCount > DEFAULT_MAX_STDIN_VALUES) {
      throw new ConnectorError(
        "client_error",
        system,
        `CLI stdin JSON exceeds max value count (${DEFAULT_MAX_STDIN_VALUES})`,
      );
    }
    if (node && typeof node === "object") {
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
      } else {
        for (const entry of Object.values(node as Record<string, unknown>)) {
          walk(entry, depth + 1);
        }
      }
    }
  };
  walk(payload, 1);

  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new ConnectorError("client_error", system, "CLI stdin payload is not JSON-serializable");
  }
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > maxBytes) {
    throw new ConnectorError(
      "client_error",
      system,
      `CLI stdin JSON exceeds max size (${bytes} > ${maxBytes} bytes)`,
    );
  }
  return json;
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

function spawnNoShell(
  executable: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    signal: AbortSignal;
    timeoutMs: number;
    maxOutputBytes: number;
    stdinText?: string;
  },
): Promise<ExecResult> {
  const startedAt = Date.now();
  return new Promise((resolveExec) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let killed = false;
    let child: ReturnType<typeof spawn> | undefined;

    const killChild = () => {
      killed = true;
      try {
        child?.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    };

    const finish = (result: Omit<ExecResult, "durationMs">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener("abort", onAbort);
      resolveExec({ ...result, durationMs: Date.now() - startedAt });
    };

    const onAbort = () => {
      killChild();
      finish({ stdout, stderr, exitCode: null, killed: true });
    };

    if (options.signal.aborted) {
      finish({ stdout: "", stderr: "Aborted before spawn", exitCode: null, killed: true });
      return;
    }

    const timer = setTimeout(() => {
      killChild();
      finish({ stdout, stderr, exitCode: null, killed: true });
    }, options.timeoutMs);
    timer.unref?.();
    options.signal.addEventListener("abort", onAbort, { once: true });

    try {
      child = spawn(executable, [...args], {
        shell: false,
        env: options.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      finish({
        stdout: "",
        stderr: "",
        exitCode: null,
        killed: false,
        spawnError: err as NodeJS.ErrnoException,
      });
      return;
    }

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBytes += Buffer.byteLength(chunk, "utf8");
      if (stdoutBytes <= options.maxOutputBytes) {
        stdout += chunk;
      } else {
        killChild();
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      stderrBytes += Buffer.byteLength(chunk, "utf8");
      if (stderrBytes <= options.maxOutputBytes) {
        stderr += chunk;
      }
    });
    child.once("error", (err: NodeJS.ErrnoException) => {
      finish({ stdout, stderr, exitCode: null, killed, spawnError: err });
    });
    child.once("close", (code) => {
      finish({ stdout, stderr, exitCode: code, killed });
    });

    if (child.stdin) {
      child.stdin.on("error", () => {
        // Ignore EPIPE when child exits before consuming stdin.
      });
      if (options.stdinText !== undefined) {
        child.stdin.write(options.stdinText, "utf8");
      }
      child.stdin.end();
    }
  });
}

/**
 * Generic L1 adapter for Agent-friendly external CLIs (supporting
 * `commands --json`, `inspect --json`, `--dry-run --diff`, bounded `-f -` stdin JSON,
 * `--no-input`, `--read-only`, exit code `7` for ambiguous write outcomes, and
 * automatic secret-scrubbed audit logging).
 */
export function createCliConnector(config: CliConnectorConfig): CliConnector {
  const timeoutMs = config.requestTimeoutMs ?? 30 * SECOND_MS;
  const maxOutputBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const maxStdinBytes = config.maxStdinBytes ?? DEFAULT_MAX_STDIN_BYTES;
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

  const recordAudit = (input: {
    ctx: ConnectorCallContext;
    commandPath: string;
    mode: string;
    outcome: "ok" | "denied" | "error" | "unknown";
    exitCode: number | null;
    durationMs: number;
    options?: CliJsonCallOptions;
    errorMessage?: string;
  }) => {
    if (!config.audit) return;
    try {
      config.audit.record({
        actorId: input.options?.actorId ?? "system",
        ownerActorId: input.options?.ownerActorId,
        grantId: input.options?.grantId,
        action: `cli.${input.mode}`,
        targetUri: `coco:${config.system}:cmd/${input.commandPath}`,
        outcome: input.outcome,
        sessionId: input.options?.sessionId,
        toolCallId: input.options?.toolCallId,
        changesetId: input.options?.changesetId,
        approvalId: input.options?.approvalId,
        cliName: config.system,
        cliVersion: config.cliVersion,
        commandPath: input.commandPath,
        mode: input.mode,
        exitCode: input.exitCode,
        durationMs: input.durationMs,
        extraSecrets: input.ctx.credentialValue ? [input.ctx.credentialValue] : [],
        detail: input.errorMessage ? { error: input.errorMessage } : undefined,
      });
    } catch {
      // Audit failures must not mask execution outcomes (especially unknown write outcomes).
    }
  };

  const invokeJson = async <T>(
    ctx: ConnectorCallContext,
    rawArgs: readonly string[],
    isWrite: boolean,
    options?: CliJsonCallOptions,
  ): Promise<T> => {
    const args = [...rawArgs];
    const shouldNoInput = options?.noInput ?? config.forceNoInput ?? false;
    const shouldReadOnly =
      !isWrite && (options?.readOnly ?? config.enforceReadOnlyOnReads ?? false);
    if (shouldNoInput && !args.includes("--no-input")) args.push("--no-input");
    if (shouldReadOnly && !args.includes("--read-only")) args.push("--read-only");

    const commandPath = options?.commandPath ?? args[0] ?? "unknown";
    const mode = options?.mode ?? "execute";

    try {
      assertAllowed(args);
    } catch (err) {
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: "denied",
        exitCode: null,
        durationMs: 0,
        options,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    const stdinText =
      options?.stdinJson !== undefined
        ? serializeBoundedStdinJson(config.system, options.stdinJson, maxStdinBytes)
        : undefined;

    const env = buildSanitizedChildEnv(
      config.credentialEnvName,
      ctx.credentialValue,
      config.baseEnv ?? process.env,
    );

    const res = await spawnNoShell(config.executable, args, {
      env,
      signal: ctx.signal,
      timeoutMs,
      maxOutputBytes,
      stdinText,
    });

    const safeStderr = redactSecret(res.stderr.trim(), ctx.credentialValue).slice(0, 500);

    if (res.spawnError) {
      const kind: ConnectorError["kind"] =
        res.spawnError.code === "ENOENT" || res.spawnError.code === "EACCES"
          ? "unavailable"
          : isWrite
            ? "unknown_outcome"
            : "transient";
      const message =
        kind === "unavailable"
          ? `CLI executable "${config.executable}" unavailable (${res.spawnError.code})`
          : `CLI execution error (${res.spawnError.code}): ${redactSecret(res.spawnError.message, ctx.credentialValue)}`;
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: kind === "unknown_outcome" ? "unknown" : "error",
        exitCode: null,
        durationMs: res.durationMs,
        options,
        errorMessage: message,
      });
      throw new ConnectorError(kind, config.system, message, { cause: res.spawnError });
    }

    if (res.killed) {
      const message = safeStderr || "CLI command timed out or was aborted";
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: isWrite ? "unknown" : "error",
        exitCode: null,
        durationMs: res.durationMs,
        options,
        errorMessage: message,
      });
      throw new ConnectorError(isWrite ? "unknown_outcome" : "timeout", config.system, message);
    }

    if (res.exitCode !== 0) {
      const customKind =
        res.exitCode !== null
          ? config.classifyExitCode?.(res.exitCode, safeStderr, isWrite)
          : undefined;
      const isUnknown =
        customKind === "unknown_outcome" ||
        (res.exitCode !== null && unknownExitCodes.has(res.exitCode)) ||
        (isWrite && res.exitCode === null);
      const kind: ConnectorError["kind"] =
        customKind ?? (isUnknown ? "unknown_outcome" : "client_error");
      const message =
        safeStderr ||
        (isUnknown
          ? `CLI exited with ambiguous outcome code ${res.exitCode ?? "null"}`
          : `CLI exited with code ${res.exitCode ?? "unknown"}`);
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: isUnknown ? "unknown" : res.exitCode === 4 ? "denied" : "error",
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        options,
        errorMessage: message,
      });
      throw new ConnectorError(kind, config.system, message);
    }

    try {
      const parsed = JSON.parse(res.stdout) as T;
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: "ok",
        exitCode: 0,
        durationMs: res.durationMs,
        options,
      });
      return parsed;
    } catch (err) {
      const message = `CLI returned invalid JSON: ${redactSecret(err instanceof Error ? err.message : String(err), ctx.credentialValue)}`;
      recordAudit({
        ctx,
        commandPath,
        mode,
        outcome: isWrite ? "unknown" : "error",
        exitCode: 0,
        durationMs: res.durationMs,
        options,
        errorMessage: message,
      });
      throw new ConnectorError(isWrite ? "unknown_outcome" : "transient", config.system, message, {
        cause: err,
      });
    }
  };

  return {
    descriptor,
    runReadJson: (ctx, args, options) => invokeJson(ctx, args, false, options),
    runWriteJson: (ctx, args, options) => invokeJson(ctx, args, true, options),
    commands: (ctx) => invokeJson(ctx, ["commands", "--json"], false, { mode: "discover" }),
    inspect: (ctx, args = []) =>
      invokeJson(ctx, ["inspect", ...args, "--json"], false, { mode: "discover" }),
    dryRunDiff: (ctx, args) =>
      invokeJson(ctx, [...args, "--dry-run", "--diff", "--json"], false, { mode: "diff" }),
  };
}

export const CLI_DEFAULT_RETRY_HINT = {
  maxReadRetries: DEFAULT_MAX_READ_RETRIES,
  baseBackoffMs: DEFAULT_BASE_BACKOFF_MS,
} as const;
