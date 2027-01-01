import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  AGENT_PLUGIN_HOOK_EVENTS,
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_NAME_RE,
  AGENT_PLUGIN_SCHEMA_URL,
  ALLOWED_CAPABILITY_KEYS,
  ALLOWED_COCO_EXTENSION_KEYS,
  ALLOWED_MANIFEST_KEYS,
  ALLOWED_PERMISSION_KEYS,
  COCO_EXTENSION_NAMESPACE,
  HOST_ONLY_PACKAGES,
  isAgentPluginManifest,
  isPluginDiscovery,
  isReservedPluginName,
  MANIFEST_LIMITS,
  PLUGIN_NAME_RE,
  SEMVER_RE,
} from "./index.js";

export const SKIP_COPY_NAMES = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db"]);

// Source-only projects are not installable. Prefer a legacy package at the
// catalog root; never follow a dist symlink to a different install source.
export function resolvePluginPackageDir(directory) {
  const project = resolve(directory);
  if (!lstatSync(project, { throwIfNoEntry: false })?.isDirectory()) return null;
  if (existsSync(join(project, "plugin.json"))) return project;
  const output = join(project, "dist");
  if (!existsSync(join(project, "src", "plugin.json"))) return null;
  if (!lstatSync(output, { throwIfNoEntry: false })?.isDirectory()) return null;
  return existsSync(join(output, "plugin.json")) ? output : null;
}

export function isInsideRoot(rootDir, candidate) {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + sep);
}

export function sha256Hex(input) {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function renameDirWithWinRetry(from, to) {
  const maxAttempts = process.platform === "win32" ? 4 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = err?.code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      // Brief synchronous pause for Windows file indexers/AV scanners releasing freshly copied dirs.
      const until = Date.now() + 25 * attempt;
      while (Date.now() < until) {
        // bounded <= 150ms total across win32 retry attempts
      }
    }
  }
}

export class PluginSymlinkError extends Error {
  constructor(name) {
    super(`Plugin directory contains disallowed symlink: ${name}`);
    this.name = "PluginSymlinkError";
  }
}

function hashFileInto(hash, filePath, legacy) {
  // Keep base64 groups intact across short reads; only pad at the end of each file.
  const encoder = legacy ? new StringDecoder("base64") : null;
  const fd = openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead = readSync(fd, buffer, 0, buffer.length, null);
    while (bytesRead > 0) {
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(encoder ? encoder.write(chunk) : chunk);
      bytesRead = readSync(fd, buffer, 0, buffer.length, null);
    }
    if (encoder) hash.update(encoder.end());
  } finally {
    closeSync(fd);
  }
}

export function assertNoSymlinks(dir) {
  if (lstatSync(dir).isSymbolicLink()) {
    throw new PluginSymlinkError(dir);
  }
  collectPluginFiles(dir);
}

export function collectPluginFiles(rootDir, currentDir = rootDir, out = []) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      throw new PluginSymlinkError(entry.name);
    }
    if (stat.isDirectory()) {
      collectPluginFiles(rootDir, fullPath, out);
    } else if (stat.isFile()) {
      out.push(relative(rootDir, fullPath).replaceAll("\\", "/"));
    }
  }
  return out;
}

/**
 * Computes a deterministic SHA-256 checksum over ALL regular files in `pluginDir`
 * (including helper modules and `skills/` content) and verifies declared entry files
 * exist inside `pluginDir`. Rejects symlinks and path escapes.
 */
export function computePluginChecksum(pluginDir, manifest) {
  return hashPluginDirectory(pluginDir, manifest, false);
}

// Both encodings shipped with v1 locks. New installations always use the current format.
export function matchesPluginChecksum(pluginDir, manifest, expected) {
  return (
    computePluginChecksum(pluginDir, manifest) === expected ||
    hashPluginDirectory(pluginDir, manifest, true) === expected
  );
}

function hashPluginDirectory(pluginDir, manifest, legacy) {
  const rootDir = resolve(pluginDir);
  if (lstatSync(rootDir).isSymbolicLink()) {
    throw new PluginSymlinkError(rootDir);
  }
  const declared = ["plugin.json"];
  for (const rel of [
    manifest.capabilities?.contract,
    manifest.capabilities?.server,
    manifest.capabilities?.web,
    manifest.format === "agent-plugins" ? undefined : manifest.capabilities?.skills,
  ]) {
    if (rel) declared.push(rel);
  }
  for (const relPath of declared) {
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new Error(`Declared plugin path "${relPath}" escapes plugin directory`);
    }
    if (!existsSync(absPath)) {
      throw new Error(`Declared plugin path does not exist: "${relPath}"`);
    }
  }
  const files = collectPluginFiles(rootDir, rootDir, []);
  const uniqueSorted = [...new Set(files)].sort();
  const hash = createHash("sha256");
  for (let i = 0; i < uniqueSorted.length; i += 1) {
    const relPath = uniqueSorted[i];
    const absPath = resolve(rootDir, relPath);
    if (!isInsideRoot(rootDir, absPath)) {
      throw new Error(`Plugin file "${relPath}" escapes plugin directory`);
    }
    if (i > 0) hash.update("\n--\n", "utf8");
    hash.update(legacy ? `${relPath}\n` : `${relPath}\0`, "utf8");
    hashFileInto(hash, absPath, legacy);
  }
  return hash.digest("hex");
}

export function savePluginLock(lockPath, lock) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const tempPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  renameSync(tempPath, lockPath);
}

/**
 * Atomically copies `sourceDir` into `targetDir` using a staging directory,
 * Win32 retry semantics, and rollback to the previous directory on failure.
 */
export function copyPluginDirAtomically(sourceDir, targetDir, pluginsRootDir, options = {}) {
  if (!options.portable) assertNoSymlinks(sourceDir);
  else if (lstatSync(sourceDir).isSymbolicLink()) throw new PluginSymlinkError(sourceDir);
  const stagingDir = resolve(pluginsRootDir, `.staging-${Date.now()}-${randomUUID().slice(0, 8)}`);
  const backupDir = resolve(pluginsRootDir, `.backup-${Date.now()}-${randomUUID().slice(0, 8)}`);
  let movedOld = false;
  try {
    cpSync(sourceDir, stagingDir, {
      recursive: true,
      filter: (src) => {
        const rel = relative(sourceDir, src);
        if (!rel) return true;
        // Portable components fail independently. Never follow or install a
        // package link, even if it appears between validation and staging.
        if (options.portable) {
          const stat = lstatSync(src);
          if (!stat.isDirectory() && !stat.isFile()) {
            if (rel === "plugin.json") throw new PluginSymlinkError(rel);
            return false;
          }
        }
        return !rel.split(sep).some((seg) => SKIP_COPY_NAMES.has(seg));
      },
    });
    if (options.portable) assertNoSymlinks(stagingDir);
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
    throw err;
  }
}

function readJson(filePath, findings, label, required) {
  if (!existsSync(filePath)) {
    if (required) findings.push(`Missing ${label}: ${filePath}`);
    return null;
  }
  try {
    if (!lstatSync(filePath).isFile()) throw new Error("Expected a regular file");
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    findings.push(`Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function validateDisplayFields(fields, findings, legacy = false) {
  for (const key of legacy ? ["title", "description"] : ["title"]) {
    const value = fields[key];
    if (!legacy && value === undefined) continue;
    if (typeof value !== "string" || !value.trim() || value.trim().length > MANIFEST_LIMITS[key])
      findings.push(`plugin.json "${key}" must contain 1-${MANIFEST_LIMITS[key]} characters`);
  }
  if (
    fields.icon !== undefined &&
    (typeof fields.icon !== "string" ||
      !/^[a-z0-9-]+$/.test(fields.icon.trim()) ||
      fields.icon.trim().length > MANIFEST_LIMITS.icon)
  )
    findings.push("Invalid plugin.json icon");
}
function validateCapabilities(rootDir, capabilities, findings, prefix) {
  if (capabilities === undefined) return;
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) {
    findings.push(`${prefix} capabilities must be an object`);
    return;
  }
  for (const [key, val] of Object.entries(capabilities)) {
    if (!ALLOWED_CAPABILITY_KEYS.has(key)) {
      findings.push(`${prefix} capabilities contains disallowed key "${key}"`);
      continue;
    }
    if (typeof val !== "string" || !val.trim() || val.trim().length > MANIFEST_LIMITS.capability) {
      findings.push(`${prefix} capabilities.${key} must be a non-empty relative path`);
      continue;
    }
    if (!isInsideRoot(rootDir, resolve(rootDir, val))) {
      findings.push(`${prefix} capabilities.${key} escapes plugin directory ("${val}")`);
      continue;
    }
    if (!existsSync(resolve(rootDir, val))) {
      findings.push(`${prefix} capabilities.${key} target does not exist ("${val}")`);
    }
  }
}

function validatePermissions(permissions, findings, prefix) {
  if (permissions === undefined) return;
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
    findings.push(`${prefix} permissions must be an object`);
    return;
  }
  for (const [key, val] of Object.entries(permissions)) {
    if (!ALLOWED_PERMISSION_KEYS.has(key)) {
      findings.push(`${prefix} permissions contains disallowed key "${key}"`);
      continue;
    }
    if (
      !Array.isArray(val) ||
      val.some(
        (entry) =>
          typeof entry !== "string" || !entry.trim() || entry.trim().length > MANIFEST_LIMITS[key],
      )
    ) {
      findings.push(`${prefix} permissions.${key} must be an array of non-empty strings`);
    }
  }
}

function validateAgentManifest(rootDir, manifest, findings, options) {
  if (manifest.$schema !== AGENT_PLUGIN_SCHEMA_URL) {
    findings.push(
      `plugin.json "$schema" must be "${AGENT_PLUGIN_SCHEMA_URL}" (got "${manifest.$schema}")`,
    );
  }
  if (
    typeof manifest.name !== "string" ||
    manifest.name.length < 1 ||
    manifest.name.length > MANIFEST_LIMITS.name ||
    !AGENT_PLUGIN_NAME_RE.test(manifest.name)
  ) {
    findings.push(
      'plugin.json "name" must be 1-64 lowercase alphanumeric characters with single "-" or "." separators',
    );
  } else if (!options.allowReserved && isReservedPluginName(manifest.name)) {
    findings.push(`plugin.json "name" "${manifest.name}" uses a reserved prefix`);
  }
  if (manifest.version !== undefined && typeof manifest.version !== "string") {
    findings.push('plugin.json "version" must be a string');
  }
  if (manifest.displayName !== undefined && typeof manifest.displayName !== "string") {
    findings.push('plugin.json "displayName" must be a string');
  }
  if (manifest.description !== undefined && typeof manifest.description !== "string") {
    findings.push('plugin.json "description" must be a string');
  }
  for (const key of [
    "homepage",
    "repository",
    "license",
    "privacyPolicyUrl",
    "termsOfServiceUrl",
  ]) {
    if (manifest[key] !== undefined && typeof manifest[key] !== "string")
      findings.push(`plugin.json ${key} must be a string`);
  }
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (
    manifest.author !== undefined &&
    (!object(manifest.author) ||
      Object.entries(manifest.author).some(
        ([key, value]) => !["name", "email", "url"].includes(key) || typeof value !== "string",
      ))
  ) {
    findings.push("plugin.json author must contain only name, email and url strings");
  }
  if (
    manifest.keywords !== undefined &&
    (!Array.isArray(manifest.keywords) ||
      manifest.keywords.some((value) => typeof value !== "string"))
  )
    findings.push("plugin.json keywords must be an array of strings");
  if (manifest.extensions !== undefined) {
    if (
      !manifest.extensions ||
      typeof manifest.extensions !== "object" ||
      Array.isArray(manifest.extensions)
    ) {
      findings.push('plugin.json "extensions" must be an object');
    } else {
      if (Object.values(manifest.extensions).some((value) => !object(value)))
        findings.push("plugin.json extension values must be objects");
      const cocoExt = manifest.extensions[COCO_EXTENSION_NAMESPACE];
      if (cocoExt && typeof cocoExt === "object" && !Array.isArray(cocoExt)) {
        validateDisplayFields(cocoExt, findings);
        if (cocoExt.discovery !== undefined && !isPluginDiscovery(cocoExt.discovery))
          findings.push("Invalid plugin.json Coco extension discovery");
        for (const key of Object.keys(cocoExt)) {
          if (!ALLOWED_COCO_EXTENSION_KEYS.has(key)) {
            findings.push(
              `plugin.json extensions["${COCO_EXTENSION_NAMESPACE}"] contains disallowed key "${key}"`,
            );
          }
        }
        validateCapabilities(
          rootDir,
          cocoExt.capabilities,
          findings,
          `plugin.json extensions["${COCO_EXTENSION_NAMESPACE}"]`,
        );
        validatePermissions(
          cocoExt.permissions,
          findings,
          `plugin.json extensions["${COCO_EXTENSION_NAMESPACE}"]`,
        );
      }
    }
  }
}

function validateLegacyManifest(rootDir, manifest, findings, options) {
  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      findings.push(`plugin.json contains disallowed key "${key}"`);
    }
  }
  if (
    typeof manifest.name !== "string" ||
    manifest.name.length > MANIFEST_LIMITS.name ||
    !PLUGIN_NAME_RE.test(manifest.name)
  ) {
    findings.push('plugin.json "name" must be dot-separated kebab-case');
  } else if (!options.allowReserved && isReservedPluginName(manifest.name)) {
    findings.push(`plugin.json "name" "${manifest.name}" uses a reserved prefix`);
  }
  if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
    findings.push('plugin.json "version" must be valid semver');
  }
  validateDisplayFields(manifest, findings, true);
  if (manifest.discovery !== undefined && !isPluginDiscovery(manifest.discovery))
    findings.push("Invalid plugin.json discovery");
  validateCapabilities(rootDir, manifest.capabilities, findings, "plugin.json");
  validatePermissions(manifest.permissions, findings, "plugin.json");
}

function validateMcpFile(rootDir, findings) {
  const mcpPath = resolve(rootDir, "mcp.json");
  if (existsSync(mcpPath)) {
    const mcp = readJson(mcpPath, findings, "mcp.json", false);
    if (mcp && typeof mcp === "object" && !Array.isArray(mcp)) {
      if (mcp.$schema !== AGENT_PLUGIN_MCP_SCHEMA_URL) {
        findings.push(
          `mcp.json "$schema" must be "${AGENT_PLUGIN_MCP_SCHEMA_URL}" (got "${mcp.$schema}")`,
        );
      }
      if (!mcp.mcpServers || typeof mcp.mcpServers !== "object" || Array.isArray(mcp.mcpServers)) {
        findings.push('mcp.json "mcpServers" must be an object');
      } else {
        for (const [serverName, cfg] of Object.entries(mcp.mcpServers)) {
          if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
            findings.push(`mcp.json mcpServers["${serverName}"] must be an object`);
            continue;
          }
          if (cfg.type === "stdio") {
            if (typeof cfg.command !== "string" || !cfg.command.trim()) {
              findings.push(`mcp.json mcpServers["${serverName}"].command is required`);
            }
          } else if (cfg.type === "streamable-http" || cfg.type === "sse") {
            if (typeof cfg.url !== "string" || !cfg.url.trim()) {
              findings.push(`mcp.json mcpServers["${serverName}"].url is required`);
            }
          } else {
            findings.push(
              `mcp.json mcpServers["${serverName}"].type must be "stdio", "streamable-http", or "sse"`,
            );
          }
        }
      }
    } else if (mcp !== null) {
      findings.push("mcp.json root must be a JSON object");
    }
  }
}

function validateHooksFile(rootDir, findings) {
  const hooksPath = resolve(rootDir, "hooks.json");
  if (existsSync(hooksPath)) {
    const hooks = readJson(hooksPath, findings, "hooks.json", false);
    if (hooks && typeof hooks === "object" && !Array.isArray(hooks)) {
      if (hooks.$schema !== AGENT_PLUGIN_HOOKS_SCHEMA_URL) {
        findings.push(
          `hooks.json "$schema" must be "${AGENT_PLUGIN_HOOKS_SCHEMA_URL}" (got "${hooks.$schema}")`,
        );
      }
      if (!hooks.hooks || typeof hooks.hooks !== "object" || Array.isArray(hooks.hooks)) {
        findings.push('hooks.json "hooks" must be an object');
      } else {
        for (const [eventName, handlers] of Object.entries(hooks.hooks)) {
          if (!AGENT_PLUGIN_HOOK_EVENTS.has(eventName)) {
            findings.push(`hooks.json contains unsupported event "${eventName}"`);
            continue;
          }
          if (!Array.isArray(handlers) || handlers.length === 0) {
            findings.push(`hooks.json hooks.${eventName} must be a non-empty array`);
            continue;
          }
          for (const handler of handlers) {
            if (
              !handler ||
              typeof handler !== "object" ||
              typeof handler.command !== "string" ||
              !handler.command.trim()
            ) {
              findings.push(`hooks.json hooks.${eventName} handler requires a non-empty "command"`);
            }
          }
        }
      }
    } else if (hooks !== null) {
      findings.push("hooks.json root must be a JSON object");
    }
  }
}

function validatePackage(pkg, manifest, findings) {
  if (pkg && typeof pkg === "object" && !Array.isArray(pkg)) {
    if (pkg.type !== "module") {
      findings.push('package.json must set "type": "module"');
    }
    if (manifest?.version && pkg.version !== manifest.version) {
      findings.push(
        `package.json version ("${pkg.version}") does not match plugin.json version ("${manifest.version}")`,
      );
    }
    const deps = pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {};
    for (const depName of Object.keys(deps)) {
      if (HOST_ONLY_PACKAGES.has(depName)) {
        findings.push(
          `Host package "${depName}" must be in peerDependencies/devDependencies, not dependencies`,
        );
      }
    }
    if (pkg.exports && typeof pkg.exports === "object") {
      for (const [subpath, target] of Object.entries(pkg.exports)) {
        const targetStr = typeof target === "string" ? target : JSON.stringify(target);
        if (
          /(?:^|\/)(?:own|internal)/i.test(subpath) ||
          /(?:^|\/)(?:own|internal)/i.test(targetStr)
        ) {
          findings.push(`package.json exports must not expose private/internal path "${subpath}"`);
        }
      }
    }
  } else if (pkg !== null) {
    findings.push("package.json root must be a JSON object");
  }
}

/**
 * Pure static validator for Coco and Agent Plugins 1.1.0 package directories.
 * Never imports or executes plugin code.
 */
export function checkPluginDirectory(pluginDir, options = {}) {
  const rootDir = resolve(pluginDir);
  const findings = [];

  const manifest = readJson(resolve(rootDir, "plugin.json"), findings, "plugin.json", true);
  const isAgentFormat = isAgentPluginManifest(manifest);
  const requirePackageJson =
    options.requirePackageJson !== undefined ? options.requirePackageJson : !isAgentFormat;
  const portableOnly = options.manifestOnly && isAgentFormat;
  const pkg =
    portableOnly &&
    !manifest.extensions?.[COCO_EXTENSION_NAMESPACE]?.capabilities?.server &&
    !manifest.extensions?.[COCO_EXTENSION_NAMESPACE]?.capabilities?.web
      ? null
      : readJson(resolve(rootDir, "package.json"), findings, "package.json", requirePackageJson);

  if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
    if (isAgentFormat) validateAgentManifest(rootDir, manifest, findings, options);
    else validateLegacyManifest(rootDir, manifest, findings, options);
  } else if (manifest !== null) {
    findings.push("plugin.json root must be a JSON object");
  }

  // Installation validates each portable component separately, after verifying the package.
  if (!portableOnly) {
    validateMcpFile(rootDir, findings);
    validateHooksFile(rootDir, findings);
  }
  validatePackage(pkg, manifest, findings);

  return findings;
}
