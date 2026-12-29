import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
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

/**
 * Computes a deterministic SHA-256 checksum over `plugin.json` and the declared
 * code entry files (`contract`, `server`, `web`). Rejects path escapes.
 */
export function computePluginChecksum(pluginDir: string, manifest: PluginManifest): string {
  const rootDir = resolve(pluginDir);
  const files = ["plugin.json"];
  for (const rel of [
    manifest.capabilities?.contract,
    manifest.capabilities?.server,
    manifest.capabilities?.web,
  ]) {
    if (rel) files.push(rel);
  }
  const uniqueSorted = [...new Set(files)].sort();
  const chunks: string[] = [];
  for (const relPath of uniqueSorted) {
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new AppError(
        "BAD_REQUEST",
        `Declared plugin path "${relPath}" escapes plugin directory`,
      );
    }
    if (!existsSync(absPath)) {
      throw new AppError("BAD_REQUEST", `Declared plugin file does not exist: "${relPath}"`);
    }
    chunks.push(`${relPath}\n${readFileSync(absPath, "utf8")}`);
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

/**
 * Discovers and activates locked plugins from `<dataDir>/plugins.lock.json`.
 * Guarantees fail-closed integrity verification:
 * - Unlocked, disabled, path-escaping, identity-mismatched, or tampered plugins
 *   are NEVER imported or executed.
 * - Single-plugin failures are isolated into `issues` so startup proceeds cleanly.
 */
export async function discoverAndActivatePlugins(options: {
  dataDir: string;
  host: PluginHost;
  lockPath?: string;
  pluginsRootDir?: string;
  allowReserved?: boolean;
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
    if (!entry.enabled) {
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
      if (!skillsEntry) return;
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
      const mod = await importModule(absServerEntry);
      const facet = mod.serverFacet ?? mod.default;
      if (!isServerPluginFacet(facet)) {
        issues.push({
          name: entry.name,
          version: entry.version,
          reason: "invalid_entry",
          message: `Server entry "${serverEntry}" must export a ServerPluginFacet as default or serverFacet`,
        });
        continue;
      }
      loaded.push(options.host.activate(manifest, facet, { allowReserved: options.allowReserved }));
      registerSkills();
    } catch (err) {
      issues.push({
        name: entry.name,
        version: entry.version,
        reason: "load_error",
        message: toErrorMessage(err),
      });
    }
  }

  return { loaded, issues, skillPaths };
}
