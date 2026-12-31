import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AppError, toErrorMessage } from "../errors.js";
import { logWarn } from "../logger.js";
import type { AuditLogger } from "./audit.js";
import type { UserHookRule } from "./mcp-config-store.js";
import { buildSafeChildEnv, substitutePluginVars } from "./mcp-host.js";
import {
  evaluateRunPolicy,
  type HookEventName,
  type HookHandler,
  type HooksConfig,
  HooksConfigSchema,
  type RunPolicy,
} from "./plugin-manifest.js";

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
  additionalContext?: string;
  blockReason?: string;
}

export interface HookEventOutcome {
  additionalContexts: string[];
  blockReason?: string;
}

export function loadHooksConfigFromDir(pluginDir: string): HooksConfig | null {
  const hooksPath = resolve(pluginDir, "hooks.json");
  if (!existsSync(hooksPath)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(hooksPath, "utf8"));
  } catch (err) {
    throw new AppError(
      "BAD_REQUEST",
      `Invalid JSON in hooks.json at "${hooksPath}": ${toErrorMessage(err)}`,
    );
  }
  const parsed = HooksConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `Invalid hooks.json: ${parsed.error.message}`);
  }
  return parsed.data;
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
        exitCode: 2,
        stdout: "",
        stderr: policyCheck.reason ?? "Hook command denied by host policy",
        timedOut: false,
        blockReason: policyCheck.reason ?? "Hook command denied by host policy",
      });
    }
  }

  const args = (options.handler.args ?? []).map((arg) =>
    substitutePluginVars(arg, options.pluginDir, options.pluginDataDir),
  );
  const timeoutMs = options.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;

  return new Promise<HookExecutionResult>((resolvePromise) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const child = spawn(options.handler.command, args, {
      cwd: options.pluginDir,
      shell: false,
      env: {
        ...buildSafeChildEnv(undefined, options.stripEnv),
        PLUGIN_ROOT: options.pluginDir,
        PLUGIN_DATA: options.pluginDataDir,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const result: HookExecutionResult = { exitCode, stdout, stderr, timedOut };
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          if (typeof parsed.additional_context === "string" && parsed.additional_context.trim()) {
            result.additionalContext = parsed.additional_context.trim();
          }
          if (parsed.decision === "block" && typeof parsed.reason === "string") {
            result.blockReason = parsed.reason;
          }
        } catch {
          // Non-JSON stdout is ignored unless exit code signals blocking.
        }
      }
      if (exitCode === 2 && !result.blockReason) {
        result.blockReason = stderr.trim() || "Blocked by plugin hook";
      }
      resolvePromise(result);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      finish(null);
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= MAX_HOOK_OUTPUT_BYTES) return;
      const slice = chunk.subarray(0, MAX_HOOK_OUTPUT_BYTES - stdoutBytes);
      stdoutBytes += slice.length;
      stdout += slice.toString("utf8");
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_HOOK_OUTPUT_BYTES) return;
      const slice = chunk.subarray(0, MAX_HOOK_OUTPUT_BYTES - stderrBytes);
      stderrBytes += slice.length;
      stderr += slice.toString("utf8");
    });

    child.on("error", (err) => {
      stderr += err.message;
      finish(1);
    });

    child.on("close", (code) => {
      finish(code);
    });

    try {
      child.stdin?.write(JSON.stringify(options.payload));
      child.stdin?.end();
    } catch {
      // Child may exit before stdin completes.
    }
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
    const additionalContexts: string[] = [];
    for (const entry of registered.values()) {
      const handlers = entry.config.hooks[eventName];
      if (!handlers?.length) continue;
      for (const handler of handlers) {
        const res = await runHookHandler({
          handler,
          payload: { hook_event_name: eventName, ...payload },
          pluginDir: entry.pluginDir,
          pluginDataDir: entry.pluginDataDir,
          policy: options.policy,
          stripEnv: options.stripEnv,
          timeoutMs: options.timeoutMs,
        });
        if (res.timedOut) {
          logWarn(`hook ${entry.pluginName}:${eventName} timed out`);
          options.audit?.record({
            actorId: "system",
            action: "plugin.hook_timeout",
            targetUri: `coco:plugin:${entry.pluginName}:hook:${eventName}`,
            outcome: "error",
            detail: { command: handler.command },
          });
        } else if (res.blockReason) {
          options.audit?.record({
            actorId: "system",
            action: "plugin.hook_block",
            targetUri: `coco:plugin:${entry.pluginName}:hook:${eventName}`,
            outcome: "denied",
            detail: { command: handler.command, reason: res.blockReason },
          });
          return { additionalContexts, blockReason: res.blockReason };
        }
        if (res.additionalContext) {
          additionalContexts.push(res.additionalContext);
        }
      }
    }

    for (const rule of userRules) {
      if (!rule.enabled || rule.eventName !== eventName) continue;
      mkdirSync(userDataDir, { recursive: true });
      const res = await runHookHandler({
        handler: { command: rule.command, args: rule.args },
        payload: { hook_event_name: eventName, ...payload },
        pluginDir: userDataDir,
        pluginDataDir: userDataDir,
        bypassPolicy: true,
        stripEnv: options.stripEnv,
        timeoutMs: options.timeoutMs,
      });
      if (res.timedOut) {
        logWarn(`user hook ${rule.id}:${eventName} timed out`);
        options.audit?.record({
          actorId: "system",
          action: "hook.user_timeout",
          targetUri: `coco:hook:${rule.id}:${eventName}`,
          outcome: "error",
          detail: { command: rule.command },
        });
      } else if (res.blockReason) {
        options.audit?.record({
          actorId: "system",
          action: "hook.user_block",
          targetUri: `coco:hook:${rule.id}:${eventName}`,
          outcome: "denied",
          detail: { command: rule.command, reason: res.blockReason },
        });
        return { additionalContexts, blockReason: res.blockReason };
      }
      if (res.additionalContext) {
        additionalContexts.push(res.additionalContext);
      }
    }

    return { additionalContexts };
  };

  return {
    registerPlugin: (pluginName, pluginDir) => {
      const config = loadHooksConfigFromDir(pluginDir);
      if (!config) return false;
      const pluginDataDir = join(options.pluginStateRootDir, pluginName);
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
