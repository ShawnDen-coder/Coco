import { randomUUID } from "node:crypto";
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
  loadServerPluginFacet,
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
  loaded: boolean;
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
  isPluginEnabled(name: string): boolean;
  installFromDir(
    sourceDir: string,
    options?: { allowReserved?: boolean; actorId?: string },
  ): { entry: PluginLockEntry; requiresRestart: boolean };
  hotInstallFromDir(
    sourceDir: string,
    options?: { allowReserved?: boolean; actorId?: string },
  ): Promise<{ entry: PluginLockEntry; requiresRestart: boolean; hotLoaded: boolean }>;
  setEnabled(
    name: string,
    enabled: boolean,
    options?: { actorId?: string },
  ): { entry: PluginLockEntry; requiresRestart: boolean };
  remove(name: string, options?: { actorId?: string }): { ok: true; requiresRestart: boolean };
  resolvePluginAsset(name: string, relPath: string): ResolvedPluginAsset | null;
  isRestartRequired(): boolean;
}

function isInsideRoot(rootDir: string, candidate: string): boolean {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + sep);
}

function renameDirWithWinRetry(from: string, to: string): void {
  const maxAttempts = process.platform === "win32" ? 4 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      // Brief synchronous pause for Windows file indexers/AV scanners releasing freshly copied dirs.
      const until = Date.now() + 25 * attempt;
      while (Date.now() < until) {
        // busy-wait bounded to <= 100ms on win32 retry path only
      }
    }
  }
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
  const tempPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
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

  const loadEntryManifest = (entry: PluginLockEntry): PluginManifest | null => {
    const pluginDir = resolve(pluginsRootDir, entry.dir);
    if (!isInsideRoot(pluginsRootDir, pluginDir) || !existsSync(pluginDir)) return null;
    try {
      return options.host.loadManifestFromDir(pluginDir, {
        allowReserved: options.allowReserved,
      });
    } catch {
      return null;
    }
  };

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

  const installCore = (
    sourceDir: string,
    installOpts?: { allowReserved?: boolean; actorId?: string },
  ): { entry: PluginLockEntry; targetDir: string; manifest: PluginManifest } => {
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

    assertNoEscapingSymlinks(resolvedSource, resolvedSource);
    if (!alreadyInsideRoot) {
      const stagingDir = resolve(
        pluginsRootDir,
        `.staging-${manifest.name}-${Date.now()}-${randomUUID().slice(0, 8)}`,
      );
      const backupDir = resolve(
        pluginsRootDir,
        `.backup-${manifest.name}-${Date.now()}-${randomUUID().slice(0, 8)}`,
      );
      let movedOld = false;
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
          renameDirWithWinRetry(targetDir, backupDir);
          movedOld = true;
        }
        renameDirWithWinRetry(stagingDir, targetDir);
        if (movedOld) {
          rmSync(backupDir, { recursive: true, force: true });
        }
      } catch (err) {
        if (movedOld && !existsSync(targetDir) && existsSync(backupDir)) {
          try {
            renameSync(backupDir, targetDir);
          } catch {
            // Best-effort rollback of previous plugin directory.
          }
        }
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

    options.audit?.record({
      actorId: installOpts?.actorId || "system",
      action: "plugin.install",
      targetUri: `coco:plugin:${manifest.name}`,
      outcome: "ok",
      detail: { version: manifest.version, dir: targetDirName },
    });

    return { entry, targetDir, manifest };
  };

  return {
    listInstalled: () => {
      const lock = readLock();
      const activatedByName = new Map(options.host.listActivated().map((p) => [p.name, p]));
      return lock.plugins.map((entry) => {
        const manifest = loadEntryManifest(entry);
        const active = activatedByName.get(entry.name);
        const hasServer = Boolean(manifest?.capabilities?.server);
        const loaded = !hasServer || options.host.isLoaded(entry.name);
        return {
          name: entry.name,
          version: entry.version,
          title: active?.title ?? manifest?.title ?? entry.name,
          description: manifest?.description ?? "",
          dir: entry.dir,
          enabled: entry.enabled,
          loaded,
          activated: Boolean(active),
          hasServer,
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
          entryUrl: `${normalizeAssetUrl(verified.manifest.name, webRel)}?v=${entry.checksum.slice(0, 12)}`,
        });
      }
      return result;
    },

    isPluginEnabled: (name) => {
      const lock = readLock();
      return lock.plugins.find((p) => p.name === name)?.enabled ?? false;
    },

    installFromDir: (sourceDir, installOpts) => {
      const { entry } = installCore(sourceDir, installOpts);
      restartRequired = true;
      return { entry, requiresRestart: true };
    },

    hotInstallFromDir: async (sourceDir, installOpts) => {
      const { entry, targetDir, manifest } = installCore(sourceDir, installOpts);
      let hotLoaded = true;
      if (manifest.capabilities?.server) {
        options.host.unload(manifest.name);
        try {
          const facet = await loadServerPluginFacet({
            pluginDir: targetDir,
            manifest,
            cacheKey: entry.checksum.slice(0, 12),
          });
          options.host.registerLoaded(manifest, facet, {
            allowReserved: installOpts?.allowReserved ?? options.allowReserved,
            enabled: true,
          });
        } catch {
          hotLoaded = false;
        }
      }
      const needsRestart = !hotLoaded || Boolean(manifest.capabilities?.skills);
      if (needsRestart) {
        restartRequired = true;
      }
      return { entry, requiresRestart: needsRestart, hotLoaded };
    },

    setEnabled: (name, enabled, toggleOpts) => {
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

      const manifest = loadEntryManifest(updated);
      const hasServer = Boolean(manifest?.capabilities?.server);
      const hasSkills = Boolean(manifest?.capabilities?.skills);
      let hostToggled = true;
      if (hasServer) {
        hostToggled = options.host.setEnabled(name, enabled);
      }
      const needsRestart = (hasServer && !hostToggled) || hasSkills;
      if (needsRestart) {
        restartRequired = true;
      }

      options.audit?.record({
        actorId: toggleOpts?.actorId || "system",
        action: enabled ? "plugin.enable" : "plugin.disable",
        targetUri: `coco:plugin:${name}`,
        outcome: "ok",
        detail: { hotToggled: hostToggled && !hasSkills },
      });

      return { entry: updated, requiresRestart: needsRestart };
    },

    remove: (name, removeOpts) => {
      const lock = readLock();
      const idx = lock.plugins.findIndex((p) => p.name === name);
      if (idx === -1) {
        throw new AppError("NOT_FOUND", `Plugin not found in lockfile: "${name}"`);
      }
      const [removed] = lock.plugins.splice(idx, 1);
      const hadSkills = removed ? Boolean(loadEntryManifest(removed)?.capabilities?.skills) : false;
      options.host.unload(name);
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
      if (hadSkills) {
        restartRequired = true;
      }

      options.audit?.record({
        actorId: removeOpts?.actorId || "system",
        action: "plugin.remove",
        targetUri: `coco:plugin:${name}`,
        outcome: "ok",
      });

      return { ok: true, requiresRestart: hadSkills };
    },

    resolvePluginAsset: (name, relPath) => {
      const lock = readLock();
      const entry = lock.plugins.find((p) => p.name === name);
      if (!entry) return null;
      const verified = readVerifiedEntry(entry);
      if (!verified) return null;

      const webRel = verified.manifest.capabilities?.web;
      if (!webRel) return null;

      const cleaned = relPath.replace(/^\/+/, "");
      if (!cleaned) return null;
      // Reject dotfiles anywhere in the requested relative path.
      if (cleaned.split("/").some((seg) => seg.startsWith("."))) return null;

      const absPath = resolve(verified.pluginDir, cleaned);
      if (!isInsideRoot(verified.pluginDir, absPath) || !existsSync(absPath)) {
        return null;
      }

      // Never expose manifest or server entries to browser clients.
      // Only allow the web entry (or its subdirectory) and the explicit contract file.
      const forbidden = new Set(
        ["plugin.json", verified.manifest.capabilities?.server]
          .filter((p): p is string => Boolean(p))
          .map((p) => resolve(verified.pluginDir, p)),
      );
      if (forbidden.has(absPath)) return null;

      const absWebEntry = resolve(verified.pluginDir, webRel);
      const absContractEntry = verified.manifest.capabilities?.contract
        ? resolve(verified.pluginDir, verified.manifest.capabilities.contract)
        : null;
      const webParent = dirname(absWebEntry);
      const inWebSubdir =
        webParent !== resolve(verified.pluginDir) && isInsideRoot(webParent, absPath);
      if (absPath !== absWebEntry && absPath !== absContractEntry && !inWebSubdir) {
        return null;
      }

      const stat = lstatSync(absPath);
      if (!stat.isFile()) return null;
      return { absPath, pluginName: entry.name };
    },

    isRestartRequired: () => restartRequired,
  };
}
