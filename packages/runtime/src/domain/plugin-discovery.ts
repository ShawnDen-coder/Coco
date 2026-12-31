import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  computePluginChecksum as computeSdkPluginChecksum,
  isInsideRoot,
  matchesPluginChecksum,
} from "@coco/plugin-sdk/node";
import { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import type { ActivatedPluginRecord, PluginHost, ServerPluginFacet } from "./plugin-loader.js";
import { AGENT_PLUGIN_NAME_RE, type PluginManifest, SEMVER_RE } from "./plugin-manifest.js";

export const PluginLockEntrySchema = z
  .object({
    name: z.string().trim().min(1).max(64).regex(AGENT_PLUGIN_NAME_RE),
    version: z.string().trim().regex(SEMVER_RE),
    dir: z.string().trim().min(1).max(240),
    enabled: z.boolean().default(true),
    checksum: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/, "checksum must be a 64-char lowercase SHA-256 hex digest"),
  })
  .strict();

export const PluginLockSchema = z
  .object({
    version: z.literal(1),
    plugins: z.array(PluginLockEntrySchema).default([]),
  })
  .strict();

export type PluginLockEntry = z.infer<typeof PluginLockEntrySchema>;
export type PluginLockFile = z.infer<typeof PluginLockSchema>;

export type PluginDiscoveryIssueReason =
  | "disabled"
  | "path_escape"
  | "missing_dir"
  | "invalid_manifest"
  | "identity_mismatch"
  | "checksum_mismatch"
  | "invalid_entry"
  | "load_error";

export interface PluginDiscoveryIssue {
  name: string;
  version: string;
  reason: PluginDiscoveryIssueReason;
  message: string;
}

export interface DiscoveredPluginDir {
  name: string;
  version: string;
  pluginDir: string;
  format: "coco" | "agent-plugins";
  hasMcp: boolean;
  hasHooks: boolean;
}

export interface PluginDiscoveryResult {
  loaded: ActivatedPluginRecord[];
  issues: PluginDiscoveryIssue[];
  skillPaths: string[];
  pluginDirs: DiscoveredPluginDir[];
}

class InvalidServerEntryError extends AppError {}

function isServerPluginFacet(value: unknown): value is ServerPluginFacet {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    typeof candidate.version === "string" &&
    typeof candidate.declare === "function"
  );
}

/**
 * Computes a deterministic SHA-256 checksum over ALL regular files in `pluginDir`
 * (including helper modules and `skills/` content) and verifies declared entry files
 * exist inside `pluginDir`. Rejects symlinks and path escapes.
 */
export function computePluginChecksum(pluginDir: string, manifest: PluginManifest): string {
  try {
    return computeSdkPluginChecksum(pluginDir, manifest);
  } catch (err) {
    throw new AppError("BAD_REQUEST", toErrorMessage(err));
  }
}

export function loadPluginLock(lockPath: string): PluginLockFile | null {
  if (!existsSync(lockPath)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch (err) {
    throw new AppError(
      "BAD_REQUEST",
      `Invalid JSON in plugin lockfile "${lockPath}": ${toErrorMessage(err)}`,
    );
  }
  const parsed = PluginLockSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `Invalid plugin lockfile: ${parsed.error.message}`);
  }
  return parsed.data;
}

export async function loadServerPluginFacet(options: {
  pluginDir: string;
  manifest: PluginManifest;
  cacheKey?: string;
  importModule?: (absPath: string) => Promise<Record<string, unknown>>;
}): Promise<ServerPluginFacet> {
  const serverEntry = options.manifest.capabilities?.server;
  if (!serverEntry) {
    throw new AppError("BAD_REQUEST", `Plugin "${options.manifest.name}" has no server entry`);
  }
  const absServerEntry = resolve(options.pluginDir, serverEntry);
  if (!isInsideRoot(options.pluginDir, absServerEntry)) {
    throw new AppError("BAD_REQUEST", `Server entry "${serverEntry}" escapes plugin directory`);
  }
  const importModule =
    options.importModule ??
    ((absPath: string) => {
      const url = pathToFileURL(absPath);
      if (options.cacheKey) {
        url.searchParams.set("v", options.cacheKey);
      }
      return import(url.href) as Promise<Record<string, unknown>>;
    });
  const mod = await importModule(absServerEntry);
  const facet = mod.serverFacet ?? mod.default;
  if (!isServerPluginFacet(facet)) {
    throw new InvalidServerEntryError(
      "BAD_REQUEST",
      `Server entry "${serverEntry}" must export a ServerPluginFacet as default or serverFacet`,
    );
  }
  return facet;
}

/**
 * Discovers and activates locked plugins from `<dataDir>/plugins.lock.json`.
 * Guarantees fail-closed integrity verification:
 * - Unlocked, path-escaping, identity-mismatched, or tampered plugins are NEVER imported.
 * - When `loadDisabled` is true, disabled verified plugins are preloaded into the host
 *   cache (not mounted until toggled on) so UI switches work without restarting.
 * - Single-plugin failures are isolated into `issues` so startup proceeds cleanly.
 */
export async function discoverAndActivatePlugins(options: {
  dataDir: string;
  host: PluginHost;
  lockPath?: string;
  pluginsRootDir?: string;
  allowReserved?: boolean;
  loadDisabled?: boolean;
  importModule?: (absPath: string) => Promise<Record<string, unknown>>;
}): Promise<PluginDiscoveryResult> {
  const lockPath = options.lockPath ?? resolve(options.dataDir, "plugins.lock.json");
  const pluginsRootDir = options.pluginsRootDir ?? resolve(options.dataDir, "plugins");
  const importModule =
    options.importModule ??
    ((absPath: string) => import(pathToFileURL(absPath).href) as Promise<Record<string, unknown>>);

  const lock = loadPluginLock(lockPath);
  const loaded: ActivatedPluginRecord[] = [];
  const issues: PluginDiscoveryIssue[] = [];
  const skillPaths: string[] = [];
  const pluginDirs: DiscoveredPluginDir[] = [];

  if (!lock) {
    return { loaded, issues, skillPaths, pluginDirs };
  }

  for (const entry of lock.plugins) {
    if (!entry.enabled && !options.loadDisabled) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "disabled",
        message: "Plugin is disabled in plugins.lock.json",
      });
      continue;
    }

    const pluginDir = resolve(pluginsRootDir, entry.dir);
    if (!isInsideRoot(pluginsRootDir, pluginDir)) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "path_escape",
        message: `Plugin directory "${entry.dir}" escapes plugins root`,
      });
      continue;
    }

    if (!existsSync(pluginDir)) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "missing_dir",
        message: `Plugin directory not found: "${entry.dir}"`,
      });
      continue;
    }

    let manifest: PluginManifest;
    try {
      manifest = options.host.loadManifestFromDir(pluginDir, {
        allowReserved: options.allowReserved,
      });
    } catch (err) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "invalid_manifest",
        message: toErrorMessage(err),
      });
      continue;
    }

    if (manifest.name !== entry.name || manifest.version !== entry.version) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "identity_mismatch",
        message: `Manifest ${manifest.name}@${manifest.version} does not match lock entry ${entry.name}@${entry.version}`,
      });
      continue;
    }

    let verified: boolean;
    try {
      verified = matchesPluginChecksum(pluginDir, manifest, entry.checksum);
    } catch (err) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "invalid_manifest",
        message: toErrorMessage(err),
      });
      continue;
    }

    if (!verified) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "checksum_mismatch",
        message: "插件文件与安装记录不符，已停止加载。请确认来源后重新安装。",
      });
      continue;
    }

    const serverEntry = manifest.capabilities?.server;
    const skillsEntry = manifest.capabilities?.skills;
    const registerSkills = () => {
      if (!entry.enabled) return;
      if (skillsEntry) {
        const absSkillsDir = resolve(pluginDir, skillsEntry);
        if (isInsideRoot(pluginDir, absSkillsDir) && existsSync(absSkillsDir)) {
          skillPaths.push(absSkillsDir);
        }
        return;
      }
      // Agent Plugins 1.1.0 auto-discovers `<pluginDir>/skills`.
      const defaultSkillsDir = resolve(pluginDir, "skills");
      if (isInsideRoot(pluginDir, defaultSkillsDir) && existsSync(defaultSkillsDir)) {
        skillPaths.push(defaultSkillsDir);
      }
    };
    const recordPluginDir = () => {
      if (!entry.enabled) return;
      pluginDirs.push({
        name: manifest.name,
        version: manifest.version,
        pluginDir,
        format: manifest.format ?? "coco",
        hasMcp: existsSync(resolve(pluginDir, "mcp.json")),
        hasHooks: existsSync(resolve(pluginDir, "hooks.json")),
      });
    };

    if (!serverEntry) {
      registerSkills();
      recordPluginDir();
      continue;
    }

    const absServerEntry = resolve(pluginDir, serverEntry);
    if (!isInsideRoot(pluginDir, absServerEntry)) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "path_escape",
        message: `Server entry "${serverEntry}" escapes plugin directory`,
      });
      continue;
    }

    try {
      const facet = await loadServerPluginFacet({
        pluginDir,
        manifest,
        importModule,
      });
      const result = options.host.registerLoaded(manifest, facet, {
        allowReserved: options.allowReserved,
        enabled: entry.enabled,
      });
      if (result.activated) {
        loaded.push(result.activated);
      }
      registerSkills();
      recordPluginDir();
    } catch (err) {
      const msg = toErrorMessage(err);
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: err instanceof InvalidServerEntryError ? "invalid_entry" : "load_error",
        message: msg,
      });
    }
  }

  return { loaded, issues, skillPaths, pluginDirs };
}
