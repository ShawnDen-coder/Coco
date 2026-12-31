import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { normalizePluginManifest } from "@coco/plugin-sdk";
import {
  checkPluginDirectory,
  computePluginChecksum,
  copyPluginDirAtomically,
  isInsideRoot,
  resolvePluginPackageDir,
  savePluginLock,
} from "@coco/plugin-sdk/node";

function loadLock(lockPath) {
  if (!existsSync(lockPath)) return { version: 1, plugins: [] };
  return JSON.parse(readFileSync(lockPath, "utf8"));
}

function parseArgs(argv) {
  const positional = [];
  let dataDir = resolve(".data");
  let allowReserved = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir") {
      dataDir = resolve(argv[++i] ?? "");
    } else if (arg === "--allow-reserved") {
      allowReserved = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, dataDir, allowReserved };
}

const { positional, dataDir, allowReserved } = parseArgs(process.argv.slice(2));
const [command, target] = positional;
const lockPath = join(dataDir, "plugins.lock.json");
const pluginsRootDir = join(dataDir, "plugins");

try {
  if (command === "list") {
    const lock = loadLock(lockPath);
    if (lock.plugins.length === 0) {
      console.log(`No plugins locked in ${lockPath}`);
    } else {
      for (const p of lock.plugins) {
        console.log(`${p.enabled ? "enabled " : "disabled"}  ${p.name}@${p.version}  (${p.dir})`);
      }
    }
  } else if (command === "add" && target) {
    const sourceDir = resolvePluginPackageDir(target) ?? resolve(target);
    const findings = checkPluginDirectory(sourceDir, { allowReserved, manifestOnly: true });
    if (findings.length > 0) {
      throw new Error(`Plugin check failed:\n  - ${findings.join("\n  - ")}`);
    }
    const rawManifest = JSON.parse(readFileSync(join(sourceDir, "plugin.json"), "utf8"));
    const manifest = normalizePluginManifest(rawManifest);
    if (!manifest) {
      throw new Error("Invalid plugin.json");
    }
    mkdirSync(pluginsRootDir, { recursive: true });
    const insideRoot =
      isInsideRoot(pluginsRootDir, sourceDir) && sourceDir !== resolve(pluginsRootDir);
    const dirName = insideRoot
      ? relative(pluginsRootDir, sourceDir).replaceAll("\\", "/")
      : manifest.name;
    const destDir = resolve(pluginsRootDir, dirName);
    if (!insideRoot) {
      copyPluginDirAtomically(sourceDir, destDir, pluginsRootDir, {
        portable:
          manifest.format === "agent-plugins" &&
          !manifest.capabilities?.server &&
          !manifest.capabilities?.web,
      });
    }
    const checksum = computePluginChecksum(destDir, manifest);
    const lock = loadLock(lockPath);
    const entry = {
      name: manifest.name,
      version: manifest.version,
      dir: dirName,
      enabled: true,
      checksum,
    };
    const idx = lock.plugins.findIndex((p) => p.name === manifest.name);
    if (idx === -1) lock.plugins.push(entry);
    else lock.plugins[idx] = entry;
    savePluginLock(lockPath, lock);
    console.log(`Locked ${manifest.name}@${manifest.version} -> ${lockPath}`);
  } else if ((command === "enable" || command === "disable") && target) {
    const lock = loadLock(lockPath);
    const entry = lock.plugins.find((p) => p.name === target);
    if (!entry) throw new Error(`Plugin not found in lockfile: ${target}`);
    entry.enabled = command === "enable";
    savePluginLock(lockPath, lock);
    console.log(`${command}d ${target} in ${lockPath}`);
  } else if (command === "remove" && target) {
    const lock = loadLock(lockPath);
    const idx = lock.plugins.findIndex((p) => p.name === target);
    if (idx === -1) throw new Error(`Plugin not found in lockfile: ${target}`);
    const [removed] = lock.plugins.splice(idx, 1);
    savePluginLock(lockPath, lock);
    const destDir = resolve(pluginsRootDir, removed.dir);
    if (
      isInsideRoot(pluginsRootDir, destDir) &&
      destDir !== resolve(pluginsRootDir) &&
      existsSync(destDir)
    ) {
      rmSync(destDir, { recursive: true, force: true });
    }
    console.log(`Removed ${target} from ${lockPath}`);
  } else {
    console.error(
      "Usage: pnpm plugin:lock <list|add <dir>|enable <name>|disable <name>|remove <name>> [--data-dir <dir>]",
    );
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
