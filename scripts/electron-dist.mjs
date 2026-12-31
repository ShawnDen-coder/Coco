import { dirname, join, resolve } from "node:path";

export function resolveElectronDist(executable, platform) {
  const binDir = dirname(executable);
  if (platform !== "darwin") return binDir;

  // MacPackager appends Electron.app itself when copying an unpacked distribution.
  const dist = resolve(binDir, "../../..");
  if (join(dist, "Electron.app", "Contents", "MacOS") !== binDir) {
    throw new Error(`Expected Electron.app/Contents/MacOS, got ${binDir}`);
  }
  return dist;
}
