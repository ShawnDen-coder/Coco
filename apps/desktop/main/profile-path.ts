import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/** Never split an existing installation between two roots or select a CLI profile. */
export function resolveCocoDataDir(options: {
  home: string;
  userData: string;
  dataDir?: string;
  testProfile?: boolean;
}): string {
  const legacy = join(options.userData, "data");
  const preferred = join(options.home, ".coco");
  const explicit = options.dataDir?.trim();
  const existing =
    !explicit && !options.testProfile && existsSync(legacy) && readdirSync(legacy).length > 0;
  const root = resolve(explicit || (existing || options.testProfile ? legacy : preferred));
  if (existing && existsSync(join(preferred, "coco.sqlite"))) {
    throw new Error("发现两个 Coco 数据目录。请用 DATA_DIR 明确指定一个，不能自动合并。");
  }
  // Resolve the existing prefix, including junctions above a new destination.
  let parent = root;
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  const canonical = resolve(realpathSync(parent), relative(parent, root));
  if (
    canonical.split(sep).some((part) => part.toLowerCase() === ".pi") ||
    relative(realpathSync(options.home), canonical) === "" ||
    dirname(canonical) === canonical
  ) {
    throw new Error("请选择独立的 Coco 数据目录，不能使用用户主目录或 Pi 配置目录。");
  }
  if (!explicit && root === preferred && lstatSync(root, { throwIfNoEntry: false })) {
    if (
      lstatSync(root).isSymbolicLink() ||
      (!existsSync(join(root, "coco.sqlite")) &&
        readdirSync(root).some((entry) => !["AGENTS.md", "agent", "brain"].includes(entry)))
    ) {
      throw new Error("无法确认 ~/.coco 是独立的 Coco 数据目录。请检查目录或指定 DATA_DIR。");
    }
  }
  const rootEntry = lstatSync(root, { throwIfNoEntry: false });
  if (rootEntry && !rootEntry.isDirectory()) throw new Error("Coco 数据目录不能是链接或普通文件。");
  const secrets = lstatSync(join(root, "secrets"), { throwIfNoEntry: false });
  if (secrets && !secrets.isDirectory()) throw new Error("Coco 凭据目录不能是链接或普通文件。");
  return root;
}
