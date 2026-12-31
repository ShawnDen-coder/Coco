import type { PluginManifestShape } from "./index.js";

export const SKIP_COPY_NAMES: ReadonlySet<string>;

export function resolvePluginPackageDir(directory: string): string | null;
export function isInsideRoot(rootDir: string, candidate: string): boolean;
export function sha256Hex(input: string): string;
export function renameDirWithWinRetry(from: string, to: string): void;
export class PluginSymlinkError extends Error {
  constructor(name: string);
}
export function assertNoSymlinks(dir: string): void;
export function collectPluginFiles(rootDir: string, currentDir?: string, out?: string[]): string[];
export function computePluginChecksum(pluginDir: string, manifest: PluginManifestShape): string;
export function matchesPluginChecksum(
  pluginDir: string,
  manifest: PluginManifestShape,
  expected: string,
): boolean;
export function savePluginLock(lockPath: string, lock: unknown): void;
export function copyPluginDirAtomically(
  sourceDir: string,
  targetDir: string,
  pluginsRootDir: string,
  options?: { portable?: boolean },
): void;
export function checkPluginDirectory(
  pluginDir: string,
  options?: { allowReserved?: boolean; requirePackageJson?: boolean; manifestOnly?: boolean },
): string[];
