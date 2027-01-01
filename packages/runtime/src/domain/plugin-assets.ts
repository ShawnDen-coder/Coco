import { existsSync, lstatSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import type { PluginManifest } from "./plugin-manifest.js";

const ALLOWED_WEB_SUBDIR_EXTS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".woff2",
]);

export function normalizeAssetUrl(pluginName: string, relPath: string, checksum: string): string {
  const cleaned = relPath.replace(/^\.\//, "").replaceAll("\\", "/");
  return `coco://app/plugins/${encodeURIComponent(pluginName)}/${checksum}/${cleaned
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")}`;
}
export function resolveWebAsset(
  verified: { pluginDir: string; manifest: PluginManifest },
  relPath: string,
) {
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

  // Never expose the manifest or runtime entry to the renderer.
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
  const companionWebDir = join(webParent, basename(absWebEntry, extname(absWebEntry)));
  const ext = extname(absPath).toLowerCase();
  const inWebSubdir =
    webParent !== resolve(verified.pluginDir) &&
    isInsideRoot(webParent, absPath) &&
    ALLOWED_WEB_SUBDIR_EXTS.has(ext);
  const inCompanionWebDir =
    isInsideRoot(companionWebDir, absPath) && ALLOWED_WEB_SUBDIR_EXTS.has(ext);
  if (
    absPath !== absWebEntry &&
    absPath !== absContractEntry &&
    !inWebSubdir &&
    !inCompanionWebDir
  ) {
    return null;
  }

  const stat = lstatSync(absPath);
  if (!stat.isFile()) return null;
  return { absPath, pluginName: verified.manifest.name };
}
