import { serve } from "@hono/node-server";
import { loadAndStripEnv } from "./config.js";
import { ENV } from "./env.server.js";
import { logError, logInfo } from "./logger.js";
import { createCocoRuntime } from "./runtime.js";
import { createHttpApp } from "./server.js";

const config = loadAndStripEnv(ENV);
const runtime = await createCocoRuntime(config);
let draining = false;
const app = createHttpApp({
  ...runtime.services,
  inboxDir: runtime.inboxDir,
  webDistDir: config.webDistDir,
  isDraining: () => draining,
});
const hostname = config.authMode === "local" && !config.accessToken ? "127.0.0.1" : undefined;
const server = serve({ fetch: app.fetch, port: config.port, hostname }, (info) =>
  logInfo(`server listening on port ${info.port}`),
);
runtime.start();
async function shutdown() {
  if (draining) return;
  draining = true;
  setTimeout(() => process.exit(1), config.shutdownTimeoutMs).unref();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runtime.stop();
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void shutdown().catch(logError));
