import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "vite";
import { watchPlugins } from "../../../scripts/build-plugins.mjs";
import { startElectronSupervisor } from "./dev-relaunch.mjs";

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

startElectronSupervisor({
  spawnElectron: () =>
    spawn(require("electron"), ["."], {
      stdio: "inherit",
      env: { ...process.env, COCO_DEV_PORT: String(address.port) },
    }),
  onShutdown: async (exitCode) => {
    stopPluginWatch();
    await vite.close();
    process.exitCode = exitCode;
  },
});
