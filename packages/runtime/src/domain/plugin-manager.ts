import { randomUUID } from "node:crypto";
import { type Dirent, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  checkPluginDirectory,
  copyPluginDirAtomically,
  isInsideRoot,
  matchesPluginChecksum,
  PluginSymlinkError,
  resolvePluginPackageDir,
  SKIP_COPY_NAMES,
  savePluginLock,
} from "@coco/plugin-sdk/node";
import { AppError, toErrorMessage } from "../errors.js";
import { diagnosticErrorCode, diagnosticSubject, logDiagnostic } from "../logger.js";
import type { AuditLogger } from "./audit.js";
import { normalizeAssetUrl, resolveWebAsset } from "./plugin-assets.js";
import { createPluginDevelopment } from "./plugin-development.js";
import {
  computePluginChecksum,
  loadPluginLock,
  loadServerPluginFacet,
  type PluginLockEntry,
  type PluginLockFile,
} from "./plugin-discovery.js";
import type { PluginHost } from "./plugin-loader.js";
import type { PluginManifest } from "./plugin-manifest.js";

export { savePluginLock };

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
  syncComponents(name: string): Promise<void>;
  whenComponentsReady(name: string): Promise<void>;
  watchDevelopmentPlugins(changed: (error?: string) => void): Promise<() => Promise<void>>;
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
  ): Promise<{
    entry: PluginLockEntry;
    requiresRestart: boolean;
    hotLoaded: boolean;
    hotLoadError?: string;
  }>;
  setEnabled(
    name: string,
    enabled: boolean,
    options?: { actorId?: string },
  ): { entry: PluginLockEntry; requiresRestart: boolean };
  remove(name: string, options?: { actorId?: string }): { ok: true; requiresRestart: boolean };
  resolvePluginAsset(name: string, relPath: string, checksum?: string): ResolvedPluginAsset | null;
  isRestartRequired(): boolean;
}

// Publish the lock and host changes synchronously. A busy host must leave the prior lock intact.
function publishLock(
  path: string,
  previous: PluginLockFile,
  next: PluginLockFile,
  activate: () => void,
) {
  savePluginLock(path, next);
  try {
    activate();
  } catch (error) {
    savePluginLock(path, previous);
    throw error;
  }
}

export function createPluginManager(options: {
  dataDir: string;
  host: PluginHost;
  lockPath?: string;
  pluginsRootDir?: string;
  catalogDirs?: string[];
  onRemove?: (name: string) => void;
  audit?: AuditLogger;
  allowReserved?: boolean;
  /** Clear the previous package issue on recovery or removal; replace it on failure. */
  onPackageIssueChanged?: (entry: PluginLockEntry, error?: string) => void;
  onComponentsChanged?: (
    name: string,
    plugin: { pluginDir: string; manifest: PluginManifest } | null,
  ) => Promise<void>;
}): PluginManager {
  const lockPath = options.lockPath ?? resolve(options.dataDir, "plugins.lock.json");
  const pluginsRootDir = options.pluginsRootDir ?? resolve(options.dataDir, "plugins");
  const catalogDirs = options.catalogDirs ?? [];
  let restartRequired = false;
  let development: ReturnType<typeof createPluginDevelopment> | undefined;
  const currentEntry = (entry: PluginLockEntry) => development?.current(entry) ?? entry;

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
      if (!matchesPluginChecksum(pluginDir, manifest, entry.checksum)) return null;
      return { pluginDir, manifest };
    } catch {
      return null;
    }
  };

  const pendingComponents = new Map<string, Promise<void>>();
  function syncComponents(name: string) {
    if (!options.onComponentsChanged) return Promise.resolve();
    const entry = readLock().plugins.find((p) => p.name === name);
    const update = options.onComponentsChanged(
      name,
      entry ? readVerifiedEntry(currentEntry(entry)) : null,
    );
    pendingComponents.set(name, update);
    void update
      .catch((err) => logDiagnostic("plugin.sync_failed", { errorCode: diagnosticErrorCode(err) }))
      .finally(() => {
        if (pendingComponents.get(name) === update) pendingComponents.delete(name);
      });
    return update;
  }

  const hasSkillsAt = (manifest: PluginManifest | null, dir: string) =>
    Boolean(
      manifest &&
        (manifest.format === "agent-plugins"
          ? existsSync(join(dir, "skills"))
          : manifest.capabilities?.skills),
    );
  const validateSource = (resolvedSource: string, allowReserved = options.allowReserved) => {
    const staticFindings = checkPluginDirectory(resolvedSource, {
      allowReserved,
      manifestOnly: true,
      requirePackageJson: existsSync(join(resolvedSource, "package.json")),
    });
    if (staticFindings.length > 0) {
      throw new AppError("BAD_REQUEST", `Plugin static check failed: ${staticFindings.join("; ")}`);
    }
    return options.host.loadManifestFromDir(resolvedSource, {
      allowReserved,
    });
  };

  const stageInstall = (
    sourceDir: string,
    installOpts?: { allowReserved?: boolean; actorId?: string },
    hot = false,
  ) => {
    const resolvedSource = resolve(sourceDir);
    if (!existsSync(resolvedSource)) {
      throw new AppError("BAD_REQUEST", `Plugin directory not found: "${resolvedSource}"`);
    }
    const allowReserved = installOpts?.allowReserved ?? options.allowReserved;
    const manifest = validateSource(resolvedSource, allowReserved);

    mkdirSync(pluginsRootDir, { recursive: true });
    const alreadyInsideRoot =
      !hot &&
      isInsideRoot(pluginsRootDir, resolvedSource) &&
      resolvedSource !== resolve(pluginsRootDir);
    const targetDirName = hot
      ? `revision-${randomUUID()}`
      : alreadyInsideRoot
        ? relative(pluginsRootDir, resolvedSource).replaceAll("\\", "/")
        : manifest.name;
    const targetDir = resolve(pluginsRootDir, targetDirName);

    if (!isInsideRoot(pluginsRootDir, targetDir)) {
      throw new AppError("BAD_REQUEST", `Plugin target directory escapes plugins root`);
    }

    if (!alreadyInsideRoot) {
      try {
        copyPluginDirAtomically(resolvedSource, targetDir, pluginsRootDir, {
          portable:
            manifest.format === "agent-plugins" &&
            !manifest.capabilities?.server &&
            !manifest.capabilities?.web,
        });
      } catch (err) {
        const msg = toErrorMessage(err);
        const code = err instanceof PluginSymlinkError ? "BAD_REQUEST" : "INTERNAL";
        throw new AppError(code, `Failed to copy plugin: ${msg}`);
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

    return { entry, targetDir, manifest };
  };

  function publishInstall(entry: PluginLockEntry, activate: () => void, actorId?: string) {
    const previous = readLock();
    const lock = { ...previous, plugins: previous.plugins.filter((p) => p.name !== entry.name) };
    lock.plugins.push(entry);
    publishLock(lockPath, previous, lock, activate);
    development?.forget(entry.name);
    development?.schedule();

    // Logging happens after publication and cannot roll back the installed files.
    try {
      options.audit?.record({
        actorId: actorId || "system",
        action: "plugin.install",
        targetUri: `coco:plugin:${entry.name}`,
        outcome: "ok",
        detail: { version: entry.version, dir: entry.dir },
      });
    } catch (error) {
      logDiagnostic("plugin.audit_failed", { errorCode: diagnosticErrorCode(error) });
    }
  }

  function discardRevision(dir: string) {
    if (!/^revision-[a-f0-9-]{36}$/.test(dir)) return;
    try {
      rmSync(resolve(pluginsRootDir, dir), { recursive: true, force: true });
    } catch (error) {
      logDiagnostic("plugin.cleanup_failed", { errorCode: diagnosticErrorCode(error) });
    }
  }
  const pendingInstalls = new Set<string>();

  return {
    syncComponents,
    whenComponentsReady: (name) => pendingComponents.get(name) ?? Promise.resolve(),
    async watchDevelopmentPlugins(changed) {
      if (development) throw new Error("Already watching development plugins");
      const watcher = createPluginDevelopment({
        root: pluginsRootDir,
        catalogDirs,
        host: options.host,
        installed(name) {
          const entry = readLock().plugins.find((plugin) => plugin.name === name);
          return entry && readVerifiedEntry(entry) ? entry : undefined;
        },
        validate: validateSource,
        published: (entry) => {
          options.onPackageIssueChanged?.(entry);
          return syncComponents(entry.name);
        },
        changed,
      });
      development = watcher;
      try {
        await watcher.start();
        return watcher.stop;
      } catch (error) {
        await watcher.stop();
        development = undefined;
        throw error;
      }
    },

    listInstalled: () => {
      const lock = readLock();
      const activatedByName = new Map(options.host.listActivated().map((p) => [p.name, p]));
      return lock.plugins.map((installed) => {
        const entry = currentEntry(installed);
        const manifest = loadEntryManifest(entry);
        const active = activatedByName.get(entry.name);
        const hasServer = Boolean(manifest?.capabilities?.server);
        const loaded = !hasServer || options.host.isLoaded(entry.name);
        return {
          name: entry.name,
          version: entry.version,
          title: active?.title ?? manifest?.title ?? entry.name,
          description: manifest?.description ?? "",
          dir: installed.dir,
          enabled: entry.enabled,
          loaded,
          activated: Boolean(active),
          hasServer,
          hasWeb: Boolean(manifest?.capabilities?.web),
          hasSkills: hasSkillsAt(manifest, resolve(pluginsRootDir, entry.dir)),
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
          const project = resolve(resolvedCatalog, entry.name);
          if (!isInsideRoot(resolvedCatalog, project)) continue;
          let candidateDir: string | null;
          try {
            candidateDir = resolvePluginPackageDir(project);
          } catch {
            continue;
          }
          if (!candidateDir) continue;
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
            hasSkills: hasSkillsAt(manifest, candidateDir),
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
      for (const entry of lock.plugins.map(currentEntry)) {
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
          entryUrl: normalizeAssetUrl(verified.manifest.name, webRel, entry.checksum),
        });
      }
      return result;
    },

    isPluginEnabled: (name) => {
      const lock = readLock();
      return lock.plugins.find((p) => p.name === name)?.enabled ?? false;
    },

    installFromDir: (sourceDir, installOpts) => {
      const { entry } = stageInstall(sourceDir, installOpts);
      publishInstall(entry, () => {}, installOpts?.actorId);
      void syncComponents(entry.name);
      restartRequired = true;
      return { entry, requiresRestart: true };
    },

    hotInstallFromDir: async (sourceDir, installOpts) => {
      const { entry, targetDir, manifest } = stageInstall(sourceDir, installOpts, true);
      const name = entry.name;
      if (pendingInstalls.has(name)) {
        discardRevision(entry.dir);
        throw new AppError("CONFLICT", "Installation already pending");
      }
      pendingInstalls.add(name);
      const previous = readLock().plugins.find((p) => p.name === name);
      let hotLoadError: string | undefined;
      let hotLoaded = false;
      try {
        const facet = manifest.capabilities?.server
          ? await loadServerPluginFacet({ pluginDir: targetDir, manifest })
          : null;
        const current = readLock().plugins.find((p) => p.name === name);
        if (JSON.stringify(current) !== JSON.stringify(previous) || !readVerifiedEntry(entry))
          throw new AppError("CONFLICT", "Installation superseded or changed");
        publishInstall(
          entry,
          () => {
            if (facet)
              options.host.registerLoaded(manifest, facet, {
                allowReserved: installOpts?.allowReserved ?? options.allowReserved,
                checksum: entry.checksum,
              });
            else options.host.unload(name);
          },
          installOpts?.actorId,
        );
        hotLoaded = true;
      } catch (err) {
        hotLoadError = toErrorMessage(err);
        logDiagnostic("plugin.hot_load_failed", { subjectRef: diagnosticSubject(name) });
      } finally {
        pendingInstalls.delete(name);
        if (!hotLoaded) discardRevision(entry.dir);
      }
      if (hotLoaded) {
        options.onPackageIssueChanged?.(entry);
        await syncComponents(name);
        if (previous) discardRevision(previous.dir);
      }
      const needsRestart =
        !hotLoaded || (!options.onComponentsChanged && hasSkillsAt(manifest, targetDir));
      if (needsRestart) {
        restartRequired = true;
      }
      return {
        entry,
        requiresRestart: needsRestart,
        hotLoaded,
        ...(hotLoadError ? { hotLoadError } : {}),
      };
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
      const updated = { ...existing, enabled };
      const previous = { ...lock, plugins: [...lock.plugins] };
      lock.plugins[idx] = updated;
      if (enabled && !readVerifiedEntry(currentEntry(updated)))
        throw new AppError("CONFLICT", "Plugin package changed");
      const manifest = loadEntryManifest(currentEntry(updated));
      const hasServer = Boolean(manifest?.capabilities?.server);
      const hasSkills =
        !options.onComponentsChanged && hasSkillsAt(manifest, resolve(pluginsRootDir, updated.dir));
      let hostToggled = true;
      publishLock(lockPath, previous, lock, () => {
        if (hasServer || options.host.isLoaded(name))
          hostToggled = options.host.setEnabled(name, enabled);
      });
      development?.schedule();
      void syncComponents(name);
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
      const previous = { ...lock, plugins: [...lock.plugins] };
      const [removed] = lock.plugins.splice(idx, 1);
      const hadSkills =
        removed && !options.onComponentsChanged
          ? hasSkillsAt(loadEntryManifest(removed), resolve(pluginsRootDir, removed.dir))
          : false;
      publishLock(lockPath, previous, lock, () => {
        options.host.unload(name);
      });
      options.onRemove?.(name);
      development?.forget(name);
      development?.schedule();
      if (removed) options.onPackageIssueChanged?.(removed);
      void syncComponents(name);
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

    resolvePluginAsset: (name, relPath, checksum) => {
      const lock = readLock();
      const installed = lock.plugins.find((p) => p.name === name);
      if (!installed?.enabled) return null;
      const entry = currentEntry(installed);
      if (checksum !== undefined && checksum !== entry.checksum) return null;
      const verified = readVerifiedEntry(entry);
      if (!verified) return null;

      return resolveWebAsset(verified, relPath);
    },

    isRestartRequired: () => restartRequired,
  };
}
