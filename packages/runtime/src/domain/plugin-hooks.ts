import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import { diagnosticErrorCode, diagnosticSubject, logDiagnostic } from "../logger.js";
import type { AuditLogger } from "./audit.js";
import type { UserHookRule } from "./mcp-config-store.js";
import { buildSafeChildEnv, substitutePluginVars } from "./mcp-host.js";
import {
  evaluateRunPolicy,
  type HookEventName,
  HookEventNameSchema,
  type HookHandler,
  HookHandlerSchema,
  type HooksConfig,
  HooksConfigSchema,
  type RunPolicy,
} from "./plugin-manifest.js";
import { componentPath, pluginStatePath, resolvePluginCommand } from "./plugin-paths.js";

const DEFAULT_HOOK_TIMEOUT_MS = 10_000;
const MAX_HOOK_OUTPUT_BYTES = 256 * 1024;

export interface LoadedPluginHooks {
  pluginName: string;
  pluginDir: string;
  pluginDataDir: string;
  config: HooksConfig;
}

export interface HookEntrySummary {
  id: string;
  source: "plugin" | "user";
  pluginName?: string;
  eventName: HookEventName;
  command: string;
  args: string[];
  enabled: boolean;
}

export interface HookExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  failed?: boolean;
  allow?: boolean;
  continueReason?: string;
  additionalContext?: string;
  blockReason?: string;
}

export interface HookEventOutcome {
  additionalContexts: string[];
  allow?: boolean;
  continueReasons?: string[];
  blockReason?: string;
}

export function loadHooksConfigFromDir(pluginDir: string): HooksConfig | null {
  const hooksPath = componentPath(pluginDir, "hooks.json");
  if (!hooksPath) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(hooksPath, "utf8"));
  } catch (err) {
    throw new AppError(
      "BAD_REQUEST",
      `Invalid JSON in hooks.json at "${hooksPath}": ${toErrorMessage(err)}`,
    );
  }
  const parsed = HooksConfigSchema.extend({ hooks: z.record(z.string(), z.unknown()) }).safeParse(
    raw,
  );
  if (!parsed.success)
    throw new AppError("BAD_REQUEST", `Invalid hooks.json: ${parsed.error.message}`);
  const hooks: HooksConfig["hooks"] = {};
  for (const [name, handlers] of Object.entries(parsed.data.hooks)) {
    const event = HookEventNameSchema.safeParse(name);
    if (!event.success || !Array.isArray(handlers) || !handlers.length) {
      logDiagnostic("hook.invalid_event");
      continue;
    }
    for (const handler of handlers) {
      const entry = HookHandlerSchema.safeParse(handler);
      if (!entry.success) {
        logDiagnostic("hook.invalid_handler");
        continue;
      }
      try {
        resolvePluginCommand(entry.data.command, [], pluginDir);
        const entries = hooks[event.data] ?? [];
        entries.push(entry.data);
        hooks[event.data] = entries;
      } catch {
        logDiagnostic("hook.invalid_executable");
      }
    }
  }
  return { $schema: parsed.data.$schema, hooks };
}

const contextOutput = z.strictObject({ additional_context: z.string().min(1) });
const denyOutput = z.strictObject({ decision: z.literal("deny"), reason: z.string().min(1) });
const outputs = {
  SessionStart: contextOutput,
  UserPromptSubmit: z.union([contextOutput, denyOutput]),
  PreToolUse: z.union([denyOutput, z.strictObject({ decision: z.literal("allow") })]),
  PostToolUse: contextOutput,
  Stop: z.strictObject({ decision: z.literal("continue"), reason: z.string().min(1) }),
};

function parseResult(result: HookExecutionResult, event: unknown, native: boolean) {
  const canDeny = event === "PreToolUse" || event === "UserPromptSubmit";
  // Only Coco's own user rules retain the historical exit-2 / block convention.
  if (native && canDeny && result.exitCode === 2 && !result.failed) {
    result.blockReason = result.stderr.trim() || "Blocked by user hook";
    return;
  }
  if (result.failed || result.exitCode !== 0) {
    result.failed = true;
    return;
  }
  if (/^[\x20\t\r\n]*$/.test(result.stdout)) return;
  try {
    const raw = JSON.parse(result.stdout);
    if (
      native &&
      canDeny &&
      raw?.decision === "block" &&
      typeof raw.reason === "string" &&
      raw.reason
    ) {
      result.blockReason = raw.reason;
      return;
    }
    const output = outputs[HookEventNameSchema.parse(event)].parse(raw);
    if ("additional_context" in output) result.additionalContext = output.additional_context;
    else if (output.decision === "deny") result.blockReason = output.reason;
    else if (output.decision === "allow") result.allow = true;
    else result.continueReason = output.reason;
  } catch {
    result.failed = true;
  }
}

export function runHookHandler(options: {
  handler: HookHandler;
  payload: Record<string, unknown>;
  pluginDir: string;
  pluginDataDir: string;
  policy?: RunPolicy;
  bypassPolicy?: boolean;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
  timeoutMs?: number;
}): Promise<HookExecutionResult> {
  if (!options.bypassPolicy) {
    const policyCheck = evaluateRunPolicy(
      { kind: "command", executable: options.handler.command },
      options.policy,
    );
    if (!policyCheck.allowed) {
      return Promise.resolve({
        exitCode: null,
        failed: true,
        stdout: "",
        stderr: policyCheck.reason ?? "Hook command denied by host policy",
        timedOut: false,
        blockReason: policyCheck.reason ?? "Hook command denied by host policy",
      });
    }
  }

  const root = realpathSync(options.pluginDir);
  const data = resolve(options.pluginDataDir);
  mkdirSync(data, { recursive: true });
  const args = (options.handler.args ?? []).map((arg) => substitutePluginVars(arg, root, data));
  const executable = resolvePluginCommand(
    options.handler.command,
    args,
    root,
    options.bypassPolicy,
  );
  const timeoutMs = options.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;

  return new Promise<HookExecutionResult>((resolvePromise) => {
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let failed = false;
    const child = spawn(executable.command, executable.args, {
      cwd: root,
      shell: false,
      env: {
        ...buildSafeChildEnv(undefined, options.stripEnv),
        PLUGIN_ROOT: root,
        PLUGIN_DATA: data,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const result: HookExecutionResult = {
        exitCode,
        timedOut,
        failed,
        stdout: "",
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      try {
        result.stdout = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          Buffer.concat(stdout),
        );
      } catch {
        result.failed = true;
      }
      parseResult(result, options.payload.hook_event_name, Boolean(options.bypassPolicy));
      resolvePromise(result);
    };

    const terminate = () => {
      child.kill("SIGKILL");
      // Descendants may have inherited a pipe. Close our ends and wait for
      // the handler's close event before releasing the plugin directory.
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    timer.unref?.();

    function capture(chunks: Buffer[]) {
      let bytes = 0;
      return (chunk: Buffer) => {
        if (settled) return;
        bytes += chunk.length;
        if (bytes > MAX_HOOK_OUTPUT_BYTES) {
          failed = true;
          terminate();
        } else chunks.push(chunk);
      };
    }
    child.stdout.on("data", capture(stdout));
    child.stderr.on("data", capture(stderr));
    child.once("error", () => finish(null));
    child.once("close", finish);
    child.stdin.on("error", () => {
      failed = true;
    });
    child.stdin.end(JSON.stringify(options.payload));
  });
}

export interface PluginHooksRegistry {
  registerPlugin(pluginName: string, pluginDir: string): boolean;
  unregisterPlugin(pluginName: string): void;
  setUserRules(rules: UserHookRule[]): void;
  listRegistered(): string[];
  listDetailed(): HookEntrySummary[];
  runEvent(eventName: HookEventName, payload: Record<string, unknown>): Promise<HookEventOutcome>;
}

export function createPluginHooksRegistry(options: {
  pluginStateRootDir: string;
  policy?: RunPolicy;
  audit?: AuditLogger;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
  timeoutMs?: number;
}): PluginHooksRegistry {
  const registered = new Map<string, LoadedPluginHooks>();
  let userRules: UserHookRule[] = [];
  const userDataDir = join(options.pluginStateRootDir, "user-hooks");

  const runEvent = async (
    eventName: HookEventName,
    payload: Record<string, unknown>,
  ): Promise<HookEventOutcome> => {
    const outcome: HookEventOutcome = { additionalContexts: [] };
    const invocations = [...registered.values()].flatMap((entry) =>
      (entry.config.hooks[eventName] ?? []).map((handler) => ({
        id: entry.pluginName,
        handler,
        pluginDir: entry.pluginDir,
        pluginDataDir: entry.pluginDataDir,
        native: false,
      })),
    );
    for (const rule of userRules) {
      if (rule.enabled && rule.eventName === eventName)
        invocations.push({
          id: rule.id,
          handler: { command: rule.command, args: rule.args },
          pluginDir: userDataDir,
          pluginDataDir: userDataDir,
          native: true,
        });
    }
    const input = { ...payload, hook_event_name: eventName };
    for (const call of invocations) {
      try {
        if (call.native) mkdirSync(userDataDir, { recursive: true });
        const result = await runHookHandler({
          ...call,
          payload: input,
          policy: options.policy,
          bypassPolicy: call.native,
          stripEnv: options.stripEnv,
          timeoutMs: options.timeoutMs,
        });
        if (!result.failed) {
          if (result.additionalContext) outcome.additionalContexts.push(result.additionalContext);
          if (result.blockReason) outcome.blockReason ??= result.blockReason;
          if (result.allow) outcome.allow = true;
          if (result.continueReason) {
            outcome.continueReasons ??= [];
            outcome.continueReasons.push(result.continueReason);
          }
        }
        if (result.failed || result.blockReason) {
          const status = result.timedOut ? "timeout" : result.failed ? "failed" : "block";
          if (result.failed)
            logDiagnostic("hook.not_completed", {
              subjectRef: diagnosticSubject(call.id),
              exitCode: result.exitCode,
            });
          options.audit?.record({
            actorId: "system",
            action: (call.native ? "hook.user_" : "plugin.hook_") + status,
            targetUri: `coco:hook:${call.id}:${eventName}`,
            outcome: result.failed ? "error" : "denied",
            detail: { command: call.handler.command, exitCode: result.exitCode },
          });
        }
      } catch (err) {
        logDiagnostic("hook.failed", {
          subjectRef: diagnosticSubject(call.id),
          errorCode: diagnosticErrorCode(err),
        });
      }
    }
    if (outcome.blockReason) return { additionalContexts: [], blockReason: outcome.blockReason };
    return outcome;
  };

  return {
    registerPlugin: (pluginName, pluginDir) => {
      registered.delete(pluginName);
      const config = loadHooksConfigFromDir(pluginDir);
      if (!config) return false;
      const pluginDataDir = pluginStatePath(options.pluginStateRootDir, pluginName);
      mkdirSync(pluginDataDir, { recursive: true });
      registered.set(pluginName, { pluginName, pluginDir, pluginDataDir, config });
      return true;
    },

    unregisterPlugin: (pluginName) => {
      registered.delete(pluginName);
    },

    setUserRules: (rules) => {
      userRules = [...rules];
    },

    listRegistered: () => [...registered.keys()],

    listDetailed: () => {
      const out: HookEntrySummary[] = [];
      for (const entry of registered.values()) {
        for (const [eventName, handlers] of Object.entries(entry.config.hooks)) {
          if (!handlers) continue;
          handlers.forEach((handler, idx) => {
            out.push({
              id: `plugin:${entry.pluginName}:${eventName}:${idx}`,
              source: "plugin",
              pluginName: entry.pluginName,
              eventName: eventName as HookEventName,
              command: handler.command,
              args: handler.args ?? [],
              enabled: true,
            });
          });
        }
      }
      for (const rule of userRules) {
        out.push({
          id: rule.id,
          source: "user",
          eventName: rule.eventName,
          command: rule.command,
          args: rule.args,
          enabled: rule.enabled,
        });
      }
      return out;
    },

    runEvent,
  };
}
