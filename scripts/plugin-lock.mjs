import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { checkPluginDirectory } from "./check-plugin.mjs";

const SKIP_COPY_NAMES = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db"]);

function isInsideRoot(rootDir, candidate) {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + sep);
}

function sha256Hex(input) {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function collectFiles(rootDir, currentDir, out) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Plugin directory contains disallowed symlink: ${entry.name}`);
    }
    if (stat.isDirectory()) collectFiles(rootDir, fullPath, out);
    else if (stat.isFile()) out.push(relative(rootDir, fullPath).replaceAll("\\", "/"));
  }
}

function computeChecksum(pluginDir, manifest) {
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
    if (!isInsideRoot(rootDir, absPath) || !existsSync(absPath)) {
      throw new Error(`Invalid or missing declared plugin path: "${relPath}"`);
    }
  }
  const files = [];
  collectFiles(rootDir, rootDir, files);
  const chunks = [];
  for (const relPath of [...new Set(files)].sort()) {
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new Error(`Plugin file escapes plugin directory: "${relPath}"`);
    }
    chunks.push(`${relPath}\n${readFileSync(absPath).toString("base64")}`);
  }
  return sha256Hex(chunks.join("\n--\n"));
}

function assertNoSymlinks(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Plugin directory contains disallowed symlink: ${entry.name}`);
    }
    if (stat.isDirectory()) assertNoSymlinks(fullPath);
  }
}

function loadLock(lockPath) {
  if (!existsSync(lockPath)) return { version: 1, plugins: [] };
  return JSON.parse(readFileSync(lockPath, "utf8"));
}

function saveLock(lockPath, lock) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const tmp = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  renameSync(tmp, lockPath);
}

function parseArgs(argv) {
  const positional = [];
  let dataDir = resolve("apps/server/.data");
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
    const sourceDir = resolve(target);
    const findings = checkPluginDirectory(sourceDir, { allowReserved });
    if (findings.length > 0) {
      throw new Error(`Plugin check failed:\n  - ${findings.join("\n  - ")}`);
    }
    const manifest = JSON.parse(readFileSync(join(sourceDir, "plugin.json"), "utf8"));
    mkdirSync(pluginsRootDir, { recursive: true });
    const insideRoot =
      isInsideRoot(pluginsRootDir, sourceDir) && sourceDir !== resolve(pluginsRootDir);
    const dirName = insideRoot
      ? relative(pluginsRootDir, sourceDir).replaceAll("\\", "/")
      : manifest.name;
    const destDir = resolve(pluginsRootDir, dirName);
    if (!insideRoot) {
      assertNoSymlinks(sourceDir);
      const staging = resolve(pluginsRootDir, `.staging-${manifest.name}-${Date.now()}`);
      cpSync(sourceDir, staging, {
        recursive: true,
        filter: (src) => {
          const rel = relative(sourceDir, src);
          if (!rel) return true;
          return !rel.split(sep).some((seg) => SKIP_COPY_NAMES.has(seg));
        },
      });
      if (existsSync(destDir)) rmSync(destDir, { recursive: true, force: true });
      renameSync(staging, destDir);
    }
    const checksum = computeChecksum(destDir, manifest);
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
    saveLock(lockPath, lock);
    console.log(`Locked ${manifest.name}@${manifest.version} -> ${lockPath}`);
  } else if ((command === "enable" || command === "disable") && target) {
    const lock = loadLock(lockPath);
    const entry = lock.plugins.find((p) => p.name === target);
    if (!entry) throw new Error(`Plugin not found in lockfile: ${target}`);
    entry.enabled = command === "enable";
    saveLock(lockPath, lock);
    console.log(`${command}d ${target} in ${lockPath}`);
  } else if (command === "remove" && target) {
    const lock = loadLock(lockPath);
    const idx = lock.plugins.findIndex((p) => p.name === target);
    if (idx === -1) throw new Error(`Plugin not found in lockfile: ${target}`);
    const [removed] = lock.plugins.splice(idx, 1);
    saveLock(lockPath, lock);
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
