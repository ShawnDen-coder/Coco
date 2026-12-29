import {
  cpSync,
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { AppError, toErrorMessage } from "../errors.js";
import type { AuditLogger } from "./audit.js";
import {
  computePluginChecksum,
  loadPluginLock,
  type PluginLockEntry,
  type PluginLockFile,
} from "./plugin-discovery.js";
import type { PluginHost } from "./plugin-loader.js";
import type { PluginManifest } from "./plugin-manifest.js";

const SKIP_COPY_NAMES = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db"]);

export interface InstalledPluginSummary {
  name: string;
  version: string;
  title: string;
  description: string;
  dir: string;
  enabled: boolean;
  activated: boolean;
  hasServer: boolean;
  hasWeb: boolean;
  hasSkills: boolean;
  checksum: string;
  operationCount: number;
  connectorCount: number;
  uiActionCount: number;
}

export interface WebPluginDescriptor {
  name: string;
  version: string;
  title: string;
  entryUrl: string;
}

export interface AvailablePluginSummary {
  name: string;
  version: string;
  title: string;
  description: string;
  sourceDir: string;
  hasServer: boolean;
  hasWeb: boolean;
  hasSkills: boolean;
  installed: boolean;
  enabled: boolean;
  activated: boolean;
}

export interface ResolvedPluginAsset {
  absPath: string;
  pluginName: string;
}

export interface PluginManager {
  listInstalled(): InstalledPluginSummary[];
  listAvailable(): AvailablePluginSummary[];
  listWebPlugins(): WebPluginDescriptor[];
  installFromDir(
    sourceDir: string,
    options?: { allowReserved?: boolean },
  ): { entry: PluginLockEntry; requiresRestart: boolean };
  setEnabled(name: string, enabled: boolean): { entry: PluginLockEntry; requiresRestart: boolean };
  remove(name: string): { ok: true; requiresRestart: boolean };
  resolvePluginAsset(name: string, relPath: string): ResolvedPluginAsset | null;
  isRestartRequired(): boolean;
}

function isInsideRoot(rootDir: string, candidate: string): boolean {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + sep);
}

function assertNoEscapingSymlinks(rootDir: string, currentDir: string): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      throw new AppError(
        "BAD_REQUEST",
        `Plugin directory contains disallowed symlink: ${entry.name}`,
      );
    }
    if (stat.isDirectory()) {
      assertNoEscapingSymlinks(rootDir, fullPath);
    }
  }
}

export function savePluginLock(lockPath: string, lock: PluginLockFile): void {
  mkdirSync(dirname(lockPath), { recursive: true });
  const tempPath = `${lockPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  renameSync(tempPath, lockPath);
}

function normalizeAssetUrl(pluginName: string, relPath: string): string {
  const cleaned = relPath.replace(/^\.\//, "").replaceAll("\\", "/");
  return `/api/plugins/${encodeURIComponent(pluginName)}/${cleaned
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")}`;
}

export function createPluginManager(options: {
  dataDir: string;
  host: PluginHost;
  lockPath?: string;
  pluginsRootDir?: string;
  catalogDirs?: string[];
  audit?: AuditLogger;
  allowReserved?: boolean;
}): PluginManager {
  const lockPath = options.lockPath ?? resolve(options.dataDir, "plugins.lock.json");
  const pluginsRootDir = options.pluginsRootDir ?? resolve(options.dataDir, "plugins");
  const catalogDirs = options.catalogDirs ?? [];
  let restartRequired = false;

  const readLock = (): PluginLockFile => loadPluginLock(lockPath) ?? { version: 1, plugins: [] };

  const readVerifiedEntry = (
    entry: PluginLockEntry,
  ): { pluginDir: string; manifest: PluginManifest } | null => {
    if (!entry.enabled) return null;
    const pluginDir = resolve(pluginsRootDir, entry.dir);
    if (!isInsideRoot(pluginsRootDir, pluginDir) || !existsSync(pluginDir)) return null;
    try {
      const manifest = options.host.loadManifestFromDir(pluginDir, {
        allowReserved: options.allowReserved,
      });
      if (manifest.name !== entry.name || manifest.version !== entry.version) return null;
      const checksum = computePluginChecksum(pluginDir, manifest);
      if (checksum !== entry.checksum) return null;
      return { pluginDir, manifest };
    } catch {
      return null;
    }
  };

  return {
    listInstalled: () => {
      const lock = readLock();
      const activatedByName = new Map(options.host.listActivated().map((p) => [p.name, p]));
      return lock.plugins.map((entry) => {
        const pluginDir = resolve(pluginsRootDir, entry.dir);
        let manifest: PluginManifest | null = null;
        if (isInsideRoot(pluginsRootDir, pluginDir) && existsSync(pluginDir)) {
          try {
            manifest = options.host.loadManifestFromDir(pluginDir, {
              allowReserved: options.allowReserved,
            });
          } catch {
            manifest = null;
          }
        }
        const active = activatedByName.get(entry.name);
        return {
          name: entry.name,
          version: entry.version,
          title: active?.title ?? manifest?.title ?? entry.name,
          description: manifest?.description ?? "",
          dir: entry.dir,
          enabled: entry.enabled,
          activated: Boolean(active),
          hasServer: Boolean(manifest?.capabilities?.server),
          hasWeb: Boolean(manifest?.capabilities?.web),
          hasSkills: Boolean(manifest?.capabilities?.skills),
          checksum: entry.checksum,
          operationCount: active?.operationCount ?? 0,
          connectorCount: active?.connectorCount ?? 0,
          uiActionCount: active?.uiActionCount ?? 0,
        };
      });
    },

    listAvailable: () => {
      const lockByName = new Map(readLock().plugins.map((entry) => [entry.name, entry]));
      const activatedNames = new Set(options.host.listActivated().map((p) => p.name));
      const seen = new Set<string>();
      const results: AvailablePluginSummary[] = [];

      for (const catalogDir of catalogDirs) {
        const resolvedCatalog = resolve(catalogDir);
        if (!existsSync(resolvedCatalog)) continue;
        let entries: Dirent[];
        try {
          entries = readdirSync(resolvedCatalog, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (entry.name.startsWith(".") || SKIP_COPY_NAMES.has(entry.name)) continue;
          const candidateDir = resolve(resolvedCatalog, entry.name);
          if (!isInsideRoot(resolvedCatalog, candidateDir)) continue;
          let stat: ReturnType<typeof lstatSync>;
          try {
            stat = lstatSync(candidateDir);
          } catch {
            continue;
          }
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
          if (!existsSync(join(candidateDir, "plugin.json"))) continue;
          let manifest: PluginManifest;
          try {
            manifest = options.host.loadManifestFromDir(candidateDir, {
              allowReserved: options.allowReserved,
            });
          } catch {
            continue;
          }
          if (seen.has(manifest.name)) continue;
          seen.add(manifest.name);
          const lockEntry = lockByName.get(manifest.name);
          results.push({
            name: manifest.name,
            version: manifest.version,
            title: manifest.title,
            description: manifest.description ?? "",
            sourceDir: candidateDir,
            hasServer: Boolean(manifest.capabilities?.server),
            hasWeb: Boolean(manifest.capabilities?.web),
            hasSkills: Boolean(manifest.capabilities?.skills),
            installed: Boolean(lockEntry),
            enabled: lockEntry?.enabled ?? false,
            activated: activatedNames.has(manifest.name),
          });
        }
      }

      return results.sort((a, b) => a.title.localeCompare(b.title));
    },

    listWebPlugins: () => {
      const lock = readLock();
      const result: WebPluginDescriptor[] = [];
      for (const entry of lock.plugins) {
        const verified = readVerifiedEntry(entry);
        if (!verified) continue;
        const webRel = verified.manifest.capabilities?.web;
        if (!webRel) continue;
        const absWeb = resolve(verified.pluginDir, webRel);
        if (!isInsideRoot(verified.pluginDir, absWeb) || !existsSync(absWeb)) continue;
        result.push({
          name: verified.manifest.name,
          version: verified.manifest.version,
          title: verified.manifest.title,
          entryUrl: normalizeAssetUrl(verified.manifest.name, webRel),
        });
      }
      return result;
    },

    installFromDir: (sourceDir, installOpts) => {
      const resolvedSource = resolve(sourceDir);
      if (!existsSync(resolvedSource)) {
        throw new AppError("BAD_REQUEST", `Plugin directory not found: "${resolvedSource}"`);
      }
      const manifest = options.host.loadManifestFromDir(resolvedSource, {
        allowReserved: installOpts?.allowReserved ?? options.allowReserved,
      });

      mkdirSync(pluginsRootDir, { recursive: true });
      const alreadyInsideRoot =
        isInsideRoot(pluginsRootDir, resolvedSource) && resolvedSource !== resolve(pluginsRootDir);
      const targetDirName = alreadyInsideRoot
        ? relative(pluginsRootDir, resolvedSource).replaceAll("\\", "/")
        : manifest.name;
      const targetDir = resolve(pluginsRootDir, targetDirName);

      if (!isInsideRoot(pluginsRootDir, targetDir)) {
        throw new AppError("BAD_REQUEST", `Plugin target directory escapes plugins root`);
      }

      if (!alreadyInsideRoot) {
        assertNoEscapingSymlinks(resolvedSource, resolvedSource);
        const stagingDir = resolve(pluginsRootDir, `.staging-${manifest.name}-${Date.now()}`);
        try {
          cpSync(resolvedSource, stagingDir, {
            recursive: true,
            filter: (src) => {
              const rel = relative(resolvedSource, src);
              if (!rel) return true;
              const segments = rel.split(sep);
              return !segments.some((seg) => SKIP_COPY_NAMES.has(seg));
            },
          });
          if (existsSync(targetDir)) {
            rmSync(targetDir, { recursive: true, force: true });
          }
          renameSync(stagingDir, targetDir);
        } catch (err) {
          rmSync(stagingDir, { recursive: true, force: true });
          throw new AppError("INTERNAL", `Failed to copy plugin: ${toErrorMessage(err)}`);
        }
      }

      const checksum = computePluginChecksum(targetDir, manifest);
      const entry: PluginLockEntry = {
        name: manifest.name,
        version: manifest.version,
        dir: targetDirName,
        enabled: true,
        checksum,
      };

      const lock = readLock();
      const idx = lock.plugins.findIndex((p) => p.name === manifest.name);
      if (idx === -1) {
        lock.plugins.push(entry);
      } else {
        lock.plugins[idx] = entry;
      }
      savePluginLock(lockPath, lock);
      restartRequired = true;

      options.audit?.record({
        actorId: "user",
        action: "plugin.install",
        targetUri: `coco:plugin:${manifest.name}`,
        outcome: "ok",
        detail: { version: manifest.version, dir: targetDirName },
      });

      return { entry, requiresRestart: true };
    },

    setEnabled: (name, enabled) => {
      const lock = readLock();
      const idx = lock.plugins.findIndex((p) => p.name === name);
      if (idx === -1) {
        throw new AppError("NOT_FOUND", `Plugin not found in lockfile: "${name}"`);
      }
      const existing = lock.plugins[idx];
      if (!existing) {
        throw new AppError("NOT_FOUND", `Plugin not found in lockfile: "${name}"`);
      }
      const updated: PluginLockEntry = { ...existing, enabled };
      lock.plugins[idx] = updated;
      savePluginLock(lockPath, lock);
      restartRequired = true;

      options.audit?.record({
        actorId: "user",
        action: enabled ? "plugin.enable" : "plugin.disable",
        targetUri: `coco:plugin:${name}`,
        outcome: "ok",
      });

      return { entry: updated, requiresRestart: true };
    },

    remove: (name) => {
      const lock = readLock();
      const idx = lock.plugins.findIndex((p) => p.name === name);
      if (idx === -1) {
        throw new AppError("NOT_FOUND", `Plugin not found in lockfile: "${name}"`);
      }
      const [removed] = lock.plugins.splice(idx, 1);
      savePluginLock(lockPath, lock);
      if (removed) {
        const pluginDir = resolve(pluginsRootDir, removed.dir);
        if (
          isInsideRoot(pluginsRootDir, pluginDir) &&
          pluginDir !== resolve(pluginsRootDir) &&
          existsSync(pluginDir)
        ) {
          rmSync(pluginDir, { recursive: true, force: true });
        }
      }
      restartRequired = true;

      options.audit?.record({
        actorId: "user",
        action: "plugin.remove",
        targetUri: `coco:plugin:${name}`,
        outcome: "ok",
      });

      return { ok: true, requiresRestart: true };
    },

    resolvePluginAsset: (name, relPath) => {
      const lock = readLock();
      const entry = lock.plugins.find((p) => p.name === name);
      if (!entry) return null;
      const verified = readVerifiedEntry(entry);
      if (!verified) return null;

      const cleaned = relPath.replace(/^\/+/, "");
      if (!cleaned) return null;
      const absPath = resolve(verified.pluginDir, cleaned);
      if (!isInsideRoot(verified.pluginDir, absPath) || !existsSync(absPath)) {
        return null;
      }
      const stat = lstatSync(absPath);
      if (!stat.isFile()) return null;
      return { absPath, pluginName: entry.name };
    },

    isRestartRequired: () => restartRequired,
  };
}
