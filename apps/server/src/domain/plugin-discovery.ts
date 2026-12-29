import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import { sha256Hex } from "./canonical.js";
import type { ActivatedPluginRecord, PluginHost, ServerPluginFacet } from "./plugin-loader.js";
import { PLUGIN_NAME_RE, type PluginManifest, SEMVER_RE } from "./plugin-manifest.js";

export const PluginLockEntrySchema = z
  .object({
    name: z.string().trim().regex(PLUGIN_NAME_RE),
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

export interface PluginDiscoveryResult {
  loaded: ActivatedPluginRecord[];
  issues: PluginDiscoveryIssue[];
  skillPaths: string[];
}

function isInsideRoot(rootDir: string, candidate: string): boolean {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + sep);
}

function isServerPluginFacet(value: unknown): value is ServerPluginFacet {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    typeof candidate.version === "string" &&
    typeof candidate.declare === "function"
  );
}

const CHECKSUM_SKIP_NAMES = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db"]);

function collectPluginFiles(rootDir: string, currentDir: string, out: string[]): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (CHECKSUM_SKIP_NAMES.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new AppError(
        "BAD_REQUEST",
        `Plugin directory contains disallowed symlink: ${entry.name}`,
      );
    }
    if (entry.isDirectory()) {
      collectPluginFiles(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      out.push(relative(rootDir, fullPath).replaceAll("\\", "/"));
    }
  }
}

/**
 * Computes a deterministic SHA-256 checksum over ALL regular files in `pluginDir`
 * (including helper modules and `skills/` content) and verifies declared entry files
 * exist inside `pluginDir`. Rejects symlinks and path escapes.
 */
export function computePluginChecksum(pluginDir: string, manifest: PluginManifest): string {
  const rootDir = resolve(pluginDir);
  const declared = ["plugin.json"];
  for (const rel of [
    manifest.capabilities?.contract,
    manifest.capabilities?.server,
    manifest.capabilities?.web,
    manifest.capabilities?.skills,
  ]) {
    if (rel) declared.push(rel);
  }
  for (const relPath of declared) {
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new AppError(
        "BAD_REQUEST",
        `Declared plugin path "${relPath}" escapes plugin directory`,
      );
    }
    if (!existsSync(absPath)) {
      throw new AppError("BAD_REQUEST", `Declared plugin path does not exist: "${relPath}"`);
    }
  }
  const files: string[] = [];
  collectPluginFiles(rootDir, rootDir, files);
  const uniqueSorted = [...new Set(files)].sort();
  const chunks: string[] = [];
  for (const relPath of uniqueSorted) {
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new AppError("BAD_REQUEST", `Plugin file "${relPath}" escapes plugin directory`);
    }
    chunks.push(`${relPath}\n${readFileSync(absPath).toString("base64")}`);
  }
  return sha256Hex(chunks.join("\n--\n"));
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
    throw new AppError(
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
  if (!lock) {
    return { loaded: [], issues: [], skillPaths: [] };
  }

  const loaded: ActivatedPluginRecord[] = [];
  const issues: PluginDiscoveryIssue[] = [];
  const skillPaths: string[] = [];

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

    let actualChecksum: string;
    try {
      actualChecksum = computePluginChecksum(pluginDir, manifest);
    } catch (err) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "invalid_manifest",
        message: toErrorMessage(err),
      });
      continue;
    }

    if (actualChecksum !== entry.checksum) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "checksum_mismatch",
        message: `Checksum mismatch (expected ${entry.checksum.slice(0, 12)}, got ${actualChecksum.slice(0, 12)})`,
      });
      continue;
    }

    const serverEntry = manifest.capabilities?.server;
    const skillsEntry = manifest.capabilities?.skills;
    const registerSkills = () => {
      if (!entry.enabled || !skillsEntry) return;
      const absSkillsDir = resolve(pluginDir, skillsEntry);
      if (!isInsideRoot(pluginDir, absSkillsDir) || !existsSync(absSkillsDir)) return;
      skillPaths.push(absSkillsDir);
    };

    if (!serverEntry) {
      registerSkills();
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
    } catch (err) {
      const msg = toErrorMessage(err);
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: msg.includes("must export a ServerPluginFacet") ? "invalid_entry" : "load_error",
        message: msg,
      });
    }
  }

  return { loaded, issues, skillPaths };
}
