import { existsSync, lstatSync, realpathSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { AppError } from "../errors.js";
import { isPortableCommand } from "./plugin-manifest.js";

export function pluginStatePath(root: string, name: string) {
  // User-managed hooks and servers already own these two state directories.
  return resolve(root, name === "user" || name === "user-hooks" ? ".portable-" + name : name);
}

export function containedPath(root: string, path: string, kind: "file" | "directory") {
  const canonical = realpathSync(path);
  const stat = lstatSync(canonical);
  if (
    !isInsideRoot(realpathSync(root), canonical) ||
    !(kind === "file" ? stat.isFile() : stat.isDirectory())
  ) {
    throw new AppError("BAD_REQUEST", `Invalid plugin ${kind} or path outside its root: ${path}`);
  }
  return canonical;
}

export function componentPath(root: string, file: string) {
  const path = resolve(root, file);
  if (!existsSync(path)) return null;
  return containedPath(root, path, "file");
}

// Windows npm installs command shims rather than executables. Run the paired
// Node CLI directly, never interpolate the argument vector into cmd.exe.
export function resolvePluginCommand(command: string, args: string[], root: string, user = false) {
  if (!user && !isPortableCommand(command))
    throw new AppError("BAD_REQUEST", "Invalid plugin command");
  if (command.startsWith("./"))
    return { command: containedPath(root, resolve(root, command), "file"), args };
  if (process.platform === "win32" && /^(?:npm|npx)(?:\.cmd)?$/i.test(command)) {
    const name = command.slice(0, 3).toLowerCase();
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      if (!dir) continue;
      const bin = dir.replace(/^"|"$/g, "");
      if (existsSync(join(bin, name + ".exe"))) break;
      if (!existsSync(join(bin, name + ".cmd"))) continue;
      const cli = join(bin, "node_modules", "npm", "bin", name + "-cli.js");
      const node = join(bin, "node.exe");
      if (existsSync(cli))
        return { command: existsSync(node) ? node : "node", args: [cli, ...args] };
      break;
    }
  }
  return { command, args };
}
