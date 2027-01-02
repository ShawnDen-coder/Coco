import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "vite";
import { watchPlugins } from "../../../scripts/build-plugins.mjs";

const DEV_RELAUNCH_EXIT_CODE = 75;
const require = createRequire(import.meta.url);
execFileSync(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.electron.json"],
  { stdio: "inherit" },
);
const vite = await createServer({ server: { host: "127.0.0.1", port: 5173 } });
await vite.listen();
const address = vite.httpServer.address();
if (!address || typeof address === "string") throw new Error("Vite did not bind to loopback");
const stopPluginWatch = watchPlugins();

function startElectron() {
  const child = spawn(require("electron"), ["."], {
    stdio: "inherit",
    env: { ...process.env, COCO_DEV_PORT: String(address.port) },
  });
  child.once("exit", async (code) => {
    if (code === DEV_RELAUNCH_EXIT_CODE) {
      // Allow Windows to release Chromium cache and single-instance locks before respawning.
      setTimeout(startElectron, 200);
      return;
    }
    stopPluginWatch();
    await vite.close();
    process.exitCode = code ?? 1;
  });
}

startElectron();
