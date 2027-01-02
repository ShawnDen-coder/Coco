import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import type { AuditLogger } from "./audit.js";
import type { PluginCliDependencySpec } from "./plugin-manifest.js";
import { pluginStatePath, resolvePluginCommand } from "./plugin-paths.js";

const INSTALL_TIMEOUT_MS = 120_000;
const VERSION_TIMEOUT_MS = 10_000;
const MAX_LOG_BYTES = 64 * 1024;

export type CliInstallResult =
  { ok: true; installDir: string } | { ok: false; code: string; message: string };

export function managedCliInstallDir(stateDir: string, dependencyId: string): string {
  return join(stateDir, "tools", dependencyId);
}

export function resolveManagedCliEntry(
  stateDir: string,
  dep: Pick<PluginCliDependencySpec, "id" | "package" | "entryScript">,
): string | null {
  if (!dep.entryScript) return null;
  const installDir = managedCliInstallDir(stateDir, dep.id);
  const pkgRoot = join(installDir, "node_modules", ...dep.package.split("/"));
  const candidate = resolve(pkgRoot, dep.entryScript);
  if (!isInsideRoot(pkgRoot, candidate) || !existsSync(candidate)) return null;
  return candidate;
}

export function cleanupPluginCliTools(pluginStateRootDir: string, pluginName: string): void {
  const toolsDir = join(pluginStatePath(pluginStateRootDir, pluginName), "tools");
  if (!isInsideRoot(pluginStateRootDir, toolsDir) || !existsSync(toolsDir)) return;
  try {
    rmSync(toolsDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup during plugin removal.
  }
}

export type RunProcessFn = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
) => Promise<{ exitCode: number | null; stdout: string; stderr: string; spawnError?: string }>;

export function defaultRunProcess(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
) {
  return new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
    spawnError?: string;
  }>((resolveDone) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: {
      exitCode: number | null;
      stdout: string;
      stderr: string;
      spawnError?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolveDone(result);
    };
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onAbort = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
      finish({ exitCode: null, stdout, stderr, spawnError: "已取消安装" });
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
      finish({ exitCode: null, stdout, stderr, spawnError: "安装超时，请检查网络后重试。" });
    }, options.timeoutMs);
    timer.unref?.();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (Buffer.byteLength(stdout, "utf8") < MAX_LOG_BYTES) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (Buffer.byteLength(stderr, "utf8") < MAX_LOG_BYTES) stderr += chunk;
    });
    child.once("error", (err) => {
      finish({ exitCode: null, stdout, stderr: err.message, spawnError: err.message });
    });
    child.once("close", (code) => {
      finish({ exitCode: code, stdout, stderr });
    });
  });
}

function parseNodeMajor(raw: string): number | null {
  const match = /^v?(\d+)\./.exec(raw.trim());
  if (!match?.[1]) return null;
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) ? major : null;
}

export function createPluginCliInstaller(options: {
  pluginStateRootDir: string;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
  audit?: AuditLogger;
  runProcess?: RunProcessFn;
}) {
  const run = options.runProcess ?? defaultRunProcess;
  const inFlight = new Map<string, Promise<CliInstallResult>>();

  return {
    async install(input: {
      pluginName: string;
      dep: PluginCliDependencySpec;
      actorId?: string;
      signal?: AbortSignal;
    }): Promise<CliInstallResult> {
      const { pluginName, dep } = input;
      const key = `${pluginName}:${dep.id}`;
      const existing = inFlight.get(key);
      if (existing) return existing;

      const task = (async (): Promise<CliInstallResult> => {
        const stateDir = pluginStatePath(options.pluginStateRootDir, pluginName);
        const installDir = managedCliInstallDir(stateDir, dep.id);
        if (!isInsideRoot(options.pluginStateRootDir, installDir)) {
          return { ok: false, code: "INVALID_PATH", message: "安装目录无效" };
        }
        mkdirSync(installDir, { recursive: true });
        const pkgJsonPath = join(installDir, "package.json");
        if (!existsSync(pkgJsonPath)) {
          writeFileSync(
            pkgJsonPath,
            JSON.stringify({ name: "coco-managed-cli", private: true }, null, 2),
            "utf8",
          );
        }

        const baseEnv = { ...process.env };
        options.stripEnv?.(baseEnv);
        const spec = dep.version ? `${dep.package}@${dep.version}` : dep.package;
        const npmArgs = [
          "install",
          "--prefix",
          installDir,
          "--no-audit",
          "--no-fund",
          "--ignore-scripts",
          spec,
        ];
        const executable = resolvePluginCommand("npm", npmArgs, stateDir);

        const auditResult = (outcome: "ok" | "error", detail: Record<string, unknown>) => {
          options.audit?.record({
            actorId: input.actorId || "system",
            action: "plugin.cli_install",
            targetUri: `coco:plugin:${pluginName}/cli/${dep.id}`,
            outcome,
            detail: {
              package: dep.package,
              ...(dep.version ? { version: dep.version } : {}),
              ...detail,
            },
          });
        };

        if (dep.minNodeMajor) {
          const isNodeExe = /(?:^|[/\\])node(?:\.exe)?$/i.test(executable.command);
          const versionRes = await run(isNodeExe ? executable.command : "node", ["-v"], {
            cwd: installDir,
            env: baseEnv,
            timeoutMs: VERSION_TIMEOUT_MS,
            signal: input.signal,
          });
          if (versionRes.spawnError || versionRes.exitCode !== 0) {
            const message = `未找到 Node.js，${dep.package} 需要 Node.js ${dep.minNodeMajor} 或更高版本。`;
            auditResult("error", { code: "NODE_UNAVAILABLE" });
            return { ok: false, code: "NODE_UNAVAILABLE", message };
          }
          const major = parseNodeMajor(versionRes.stdout);
          if (major !== null && major < dep.minNodeMajor) {
            const message = `当前 Node.js 为 ${versionRes.stdout.trim()}，${dep.package} 需要 Node.js ${dep.minNodeMajor} 或更高版本。`;
            auditResult("error", {
              code: "NODE_VERSION_TOO_LOW",
              nodeVersion: versionRes.stdout.trim(),
            });
            return { ok: false, code: "NODE_VERSION_TOO_LOW", message };
          }
        }

        const res = await run(executable.command, executable.args, {
          cwd: installDir,
          env: baseEnv,
          timeoutMs: INSTALL_TIMEOUT_MS,
          signal: input.signal,
        });

        if (res.spawnError) {
          const notFound = /ENOENT/i.test(res.spawnError);
          const message = notFound
            ? `未找到 npm，请先安装 Node.js ${dep.minNodeMajor ?? 22}+ 后重试。`
            : `无法启动 npm 安装 ${dep.package}：${res.spawnError}`;
          auditResult("error", { code: notFound ? "NPM_UNAVAILABLE" : "SPAWN_ERROR" });
          return { ok: false, code: notFound ? "NPM_UNAVAILABLE" : "SPAWN_ERROR", message };
        }
        if (res.exitCode !== 0) {
          const detail = (res.stderr || res.stdout)
            .trim()
            .split("\n")
            .slice(-3)
            .join(" ")
            .slice(0, 240);
          auditResult("error", { code: "INSTALL_FAILED", exitCode: res.exitCode });
          return {
            ok: false,
            code: "INSTALL_FAILED",
            message: detail
              ? `安装 ${dep.package} 失败：${detail}`
              : `安装 ${dep.package} 失败（退出码 ${res.exitCode ?? "unknown"}），请检查网络或手动安装。`,
          };
        }
        if (dep.entryScript && !resolveManagedCliEntry(stateDir, dep)) {
          auditResult("error", { code: "ENTRY_MISSING" });
          return {
            ok: false,
            code: "ENTRY_MISSING",
            message: `已安装 ${dep.package}，但未找到预期入口 ${dep.entryScript}。`,
          };
        }

        auditResult("ok", { installDir });
        return { ok: true, installDir };
      })();

      inFlight.set(key, task);
      try {
        return await task;
      } finally {
        if (inFlight.get(key) === task) inFlight.delete(key);
      }
    },
  };
}
