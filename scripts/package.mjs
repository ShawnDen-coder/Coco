import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { resolvePluginPackageDir } from "@coco/plugin-sdk/node";
import { build, Platform } from "electron-builder";
import { resolveElectronDist } from "./electron-dist.mjs";

const desktop = resolve("apps/desktop");
const require = createRequire(join(desktop, "package.json"));
const { version, main, productName } = require("./package.json");
const stage = resolve(".stage/desktop");
const projectDir = resolve(".stage/builder");
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run pnpm package or pnpm dist");
const useNode = /\.[cm]?js$/i.test(pnpm);
const run = (...args) =>
  execFileSync(useNode ? process.execPath : pnpm, useNode ? [pnpm, ...args] : args, {
    stdio: "inherit",
  });
run("build");
await rm(stage, { recursive: true, force: true, maxRetries: 3 });
// Deploy from the frozen workspace graph, without linking back into the checkout.
run(
  "--filter",
  "@coco/desktop",
  "--config.inject-workspace-packages=true",
  "--config.node-linker=hoisted",
  "deploy",
  "--prod",
  "--ignore-scripts",
  stage,
);
await mkdir(projectDir, { recursive: true });
await writeFile(
  join(projectDir, "package.json"),
  JSON.stringify({
    name: "coco",
    version,
    productName,
    main,
    type: "module",
    description: "Local Pi desktop assistant",
    author: "Coco",
  }),
);
function bundledPlugin(name) {
  const from = resolvePluginPackageDir(resolve("packages", name));
  if (!from) throw Error(`Missing plugin build: ${name}`);
  return {
    from,
    to: `plugins/${name}`,
    filter: [
      "*.js",
      "package.json",
      "plugin.json",
      "server/**/*.js",
      "web/**/*.js",
      "web/assets/**/*",
      "skills/**/*",
    ],
  };
}
const platform = Platform.current();
const installer = process.argv.includes("--installer");
const target = { win32: "nsis", darwin: "dmg", linux: "AppImage" }[process.platform];
if (!target) throw new Error("Unsupported desktop platform");
const hasWinCert = Boolean(process.env.CSC_LINK || process.env.WIN_CSC_LINK);
const hasMacCert = Boolean(process.env.CSC_LINK);
const hasAppleNotarize =
  hasMacCert &&
  Boolean(
    (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER) ||
      (process.env.APPLE_ID &&
        process.env.APPLE_APP_SPECIFIC_PASSWORD &&
        process.env.APPLE_TEAM_ID),
  );
await build({
  projectDir,
  targets: platform.createTarget(installer ? target : "dir"),
  config: {
    appId: "dev.coco.app",
    productName,
    electronVersion: require("electron/package.json").version,
    electronDist: resolveElectronDist(require("electron"), process.platform),
    directories: { output: resolve("release") },
    // Pi discovers its own package resources, optional native modules and CLI files on disk.
    asar: false,
    npmRebuild: false,
    files: ["package.json", { from: stage, to: ".", filter: ["dist/**/*", "dist-electron/**/*"] }],
    extraResources: [
      {
        from: join(stage, "node_modules"),
        to: "app/node_modules",
        filter: ["**/*", "!.*", "!.bin/**", "!.pnpm/**"],
      },
      ...["plugin-shotgrid", "plugin-weather"].map(bundledPlugin),
    ],
    win: {
      icon: join(desktop, "public/coco-icon.ico"),
      signExecutable: Boolean(installer && hasWinCert),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder artifact macro
      artifactName: "${productName}-${version}-${arch}-Setup.${ext}",
    },
    mac: {
      icon: join(desktop, "public/coco-icon.png"),
      category: "public.app-category.productivity",
      identity: hasMacCert ? undefined : null,
      hardenedRuntime: hasMacCert,
      gatekeeperAssess: false,
      notarize: hasAppleNotarize,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder artifact macro
      artifactName: "${productName}-${version}-${arch}.${ext}",
    },
    linux: {
      icon: join(desktop, "public/coco-icon.png"),
      category: "Utility",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder artifact macro
      artifactName: "${productName}-${version}-${arch}.${ext}",
    },
  },
});
