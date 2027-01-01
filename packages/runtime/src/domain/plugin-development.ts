import { randomUUID } from "node:crypto";
import {
  existsSync,
  type FSWatcher,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  watch,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import {
  collectPluginFiles,
  copyPluginDirAtomically,
  resolvePluginPackageDir,
  SKIP_COPY_NAMES,
} from "@coco/plugin-sdk/node";
import { toErrorMessage } from "../errors.js";
import { diagnosticErrorCode, diagnosticSubject, logDiagnostic } from "../logger.js";
import {
  computePluginChecksum,
  loadServerPluginFacet,
  type PluginLockEntry,
} from "./plugin-discovery.js";
import type { PluginHost } from "./plugin-loader.js";
import type { PluginManifest } from "./plugin-manifest.js";

// Keep in-memory credentials and other live server state on UI-only edits.
function sameServerFiles(previous: string, next: string, manifest: PluginManifest) {
  const web = manifest.capabilities?.web?.replace(/^\.\//, "");
  const files = (dir: string) =>
    collectPluginFiles(dir)
      .filter((path) => path !== web && !path.startsWith("web/"))
      .sort();
  const before = files(previous);
  const after = files(next);
  return (
    before.length === after.length &&
    before.every(
      (path, i) =>
        path === after[i] &&
        readFileSync(join(previous, path)).equals(readFileSync(join(next, path))),
    )
  );
}

interface Revision {
  entry: PluginLockEntry;
  serverDir?: string;
}

// Development revisions are never written to plugins.lock.json. A distinct directory
// per revision gives the entire ESM graph (not just server.js) fresh module URLs.
export function createPluginDevelopment(options: {
  root: string;
  catalogDirs: string[];
  host: PluginHost;
  installed: (name: string) => PluginLockEntry | undefined;
  validate: (dir: string) => PluginManifest;
  changed: (error?: string) => void;
  published?: (entry: PluginLockEntry) => Promise<void>;
}) {
  const { root, host, changed } = options;
  mkdirSync(root, { recursive: true });
  const scratch = mkdtempSync(join(root, ".dev-"));
  const revisions = new Map<string, Revision>();
  const sources = new Map<string, string>();
  const unbound = new Set<string>();
  const watchers: FSWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;
  let generation = 0;
  let stopped = false;
  let pending = Promise.resolve();

  function current(installed: PluginLockEntry): PluginLockEntry {
    const revision = revisions.get(installed.name);
    return revision ? { ...revision.entry, enabled: installed.enabled } : installed;
  }

  function discard(dir: string) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      logDiagnostic("plugin.cleanup_failed", { errorCode: diagnosticErrorCode(err) });
    }
  }

  function forget(name: string, keepServerDir?: string) {
    const old = revisions.get(name);
    if (!old) return;
    revisions.delete(name);
    for (const dir of new Set([old.entry.dir, old.serverDir])) {
      if (dir && dir !== keepServerDir) discard(resolve(root, dir));
    }
  }

  async function refresh(name: string, source: string, request: number) {
    const installed = options.installed(name);
    if (!installed?.enabled) return;
    if (!lstatSync(source).isDirectory()) throw new Error("Expected a workspace directory");
    const previous = current(installed);
    const checksum = computePluginChecksum(source, host.loadManifestFromDir(source));
    if (checksum === previous.checksum) return;

    const dir = join(scratch, randomUUID());
    let published = false;
    try {
      copyPluginDirAtomically(source, dir, scratch);
      const manifest = options.validate(dir);
      if (manifest.name !== name) throw new Error("Plugin identity changed");
      if (computePluginChecksum(dir, manifest) !== checksum)
        throw new Error("Source changed while copying");
      const entry = { ...installed, version: manifest.version, checksum, dir: relative(root, dir) };
      let serverDir: string | undefined;
      if (manifest.capabilities?.server) {
        if (host.isLoaded(name) && sameServerFiles(resolve(root, previous.dir), dir, manifest)) {
          serverDir = revisions.get(name)?.serverDir;
        } else {
          const facet = await loadServerPluginFacet({ pluginDir: dir, manifest });
          if (
            stopped ||
            request !== generation ||
            options.installed(name)?.checksum !== installed.checksum
          )
            return;
          host.registerLoaded(manifest, facet, { checksum });
          serverDir = entry.dir;
        }
      } else {
        host.unload(name);
      }
      forget(name, serverDir);
      revisions.set(name, { entry, serverDir });
      published = true;
      await options.published?.(entry);
      changed();
    } finally {
      if (!published) discard(dir);
    }
  }

  function enqueue() {
    const request = generation;
    pending = pending.then(async () => {
      if (stopped || request !== generation) return;
      // A partially saved manifest at startup can be fixed without restarting.
      for (const source of unbound) {
        try {
          const { name } = host.loadManifestFromDir(source);
          if (!sources.has(name)) sources.set(name, source);
          unbound.delete(source);
        } catch (err) {
          logDiagnostic("plugin.manifest_unreadable", { errorCode: diagnosticErrorCode(err) });
        }
      }
      for (const [name, source] of sources) {
        if (stopped || request !== generation) return;
        try {
          await refresh(name, source, request);
        } catch (err) {
          if (!stopped && request === generation) changed(`${name}: ${toErrorMessage(err)}`);
        }
      }
    });
    return pending;
  }

  // Coalesce editor rename/write bursts. A superseded import cannot publish.
  function schedule() {
    if (stopped) return;
    generation++;
    clearTimeout(timer);
    timer = setTimeout(enqueue, 180);
  }

  async function start() {
    for (const catalog of options.catalogDirs) {
      if (!existsSync(catalog)) continue;
      for (const item of readdirSync(catalog, { withFileTypes: true })) {
        if (!item.isDirectory() || !item.name.startsWith("plugin-")) continue;
        const project = resolve(catalog, item.name);
        try {
          const source = resolvePluginPackageDir(project);
          if (!source) continue;
          // Compiled packages replace dist as a directory. Watch its stable
          // parent instead of the discarded directory's inode.
          const compiled = source !== project;
          const watcher = watch(project, { recursive: !compiled }, (_, path) => {
            if (compiled) {
              if (!path || path === "dist") schedule();
              return;
            }
            if (path?.split(sep).some((segment) => SKIP_COPY_NAMES.has(segment))) return;
            if (!path || /\.(?:[cm]?js|json|css)$/i.test(path)) schedule();
          });
          watcher.on("error", (err) =>
            logDiagnostic("plugin.watch_failed", {
              subjectRef: diagnosticSubject(item.name),
              errorCode: diagnosticErrorCode(err),
            }),
          );
          watchers.push(watcher);
          unbound.add(source);
        } catch (err) {
          logDiagnostic("plugin.watch_failed", {
            subjectRef: diagnosticSubject(item.name),
            errorCode: diagnosticErrorCode(err),
          });
        }
      }
    }
    await enqueue();
  }

  async function stop() {
    stopped = true;
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    await pending;
    discard(scratch);
  }

  return { start, stop, current, forget, schedule };
}
