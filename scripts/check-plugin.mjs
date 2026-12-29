import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const PLUGIN_NAME_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ALLOWED_MANIFEST_KEYS = new Set([
  "name",
  "version",
  "title",
  "description",
  "icon",
  "capabilities",
  "permissions",
]);
const ALLOWED_CAPABILITY_KEYS = new Set(["contract", "server", "web", "skills"]);
const ALLOWED_PERMISSION_KEYS = new Set(["outboundUrls", "commands", "toolsets"]);
const HOST_ONLY_PACKAGES = new Set([
  "react",
  "react-dom",
  "@openuidev/react-lang",
  "@earendil-works/pi-coding-agent",
  "@coco/server",
  "@coco/web",
]);

function isReservedName(name) {
  return name === "builtin" || name.startsWith("builtin.") || name.startsWith("coco.");
}

function readJson(filePath, findings, label) {
  if (!existsSync(filePath)) {
    findings.push(`Missing ${label}: ${filePath}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    findings.push(`Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function isInsidePluginDir(rootDir, relPath) {
  const target = resolve(rootDir, relPath);
  return target === rootDir || target.startsWith(rootDir + sep);
}

/**
 * Pure static validator for Coco plugin package directories.
 * Never imports or executes plugin code.
 */
export function checkPluginDirectory(pluginDir, options = {}) {
  const rootDir = resolve(pluginDir);
  const findings = [];

  const manifest = readJson(resolve(rootDir, "plugin.json"), findings, "plugin.json");
  const pkg = readJson(resolve(rootDir, "package.json"), findings, "package.json");

  if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
    for (const key of Object.keys(manifest)) {
      if (!ALLOWED_MANIFEST_KEYS.has(key)) {
        findings.push(`plugin.json contains disallowed key "${key}"`);
      }
    }
    if (typeof manifest.name !== "string" || !PLUGIN_NAME_RE.test(manifest.name)) {
      findings.push(`plugin.json "name" must be dot-separated kebab-case`);
    } else if (!options.allowReserved && isReservedName(manifest.name)) {
      findings.push(`plugin.json "name" "${manifest.name}" uses a reserved prefix`);
    }
    if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
      findings.push(`plugin.json "version" must be valid semver`);
    }
    if (typeof manifest.title !== "string" || !manifest.title.trim()) {
      findings.push(`plugin.json "title" is required`);
    }
    if (typeof manifest.description !== "string" || !manifest.description.trim()) {
      findings.push(`plugin.json "description" is required`);
    }
    if (manifest.capabilities && typeof manifest.capabilities === "object") {
      for (const [key, val] of Object.entries(manifest.capabilities)) {
        if (!ALLOWED_CAPABILITY_KEYS.has(key)) {
          findings.push(`plugin.json capabilities contains disallowed key "${key}"`);
          continue;
        }
        if (typeof val !== "string" || !val.trim()) {
          findings.push(`plugin.json capabilities.${key} must be a non-empty relative path`);
          continue;
        }
        if (!isInsidePluginDir(rootDir, val)) {
          findings.push(`plugin.json capabilities.${key} escapes plugin directory ("${val}")`);
          continue;
        }
        if (!existsSync(resolve(rootDir, val))) {
          findings.push(`plugin.json capabilities.${key} target does not exist ("${val}")`);
        }
      }
    }
    if (manifest.permissions && typeof manifest.permissions === "object") {
      for (const key of Object.keys(manifest.permissions)) {
        if (!ALLOWED_PERMISSION_KEYS.has(key)) {
          findings.push(`plugin.json permissions contains disallowed key "${key}"`);
        }
      }
    }
  } else if (manifest !== null) {
    findings.push("plugin.json root must be a JSON object");
  }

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

  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const allowReserved = args.includes("--allow-reserved");
  const targetDir = args.find((a) => !a.startsWith("--"));
  if (!targetDir) {
    console.error("Usage: pnpm plugin:check <plugin-dir> [--allow-reserved]");
    process.exit(1);
  }
  const findings = checkPluginDirectory(targetDir, { allowReserved });
  if (findings.length > 0) {
    console.error("Plugin check failed:");
    for (const item of findings) {
      console.error(`  - ${item}`);
    }
    process.exit(1);
  }
  console.log(`Plugin check OK: ${resolve(targetDir)}`);
}
