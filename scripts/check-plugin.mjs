import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPluginDirectory, resolvePluginPackageDir } from "@coco/plugin-sdk/node";

export { checkPluginDirectory };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const allowReserved = args.includes("--allow-reserved");
  const targetDir = args.find((a) => !a.startsWith("--"));
  if (!targetDir) {
    console.error("Usage: pnpm plugin:check <plugin-dir> [--allow-reserved]");
    process.exit(1);
  }
  const packageDir = resolvePluginPackageDir(targetDir) ?? targetDir;
  const findings = checkPluginDirectory(packageDir, { allowReserved });
  if (findings.length > 0) {
    console.error("Plugin check failed:");
    for (const item of findings) {
      console.error(`  - ${item}`);
    }
    process.exit(1);
  }
  console.log(`Plugin check OK: ${resolve(packageDir)}`);
}
