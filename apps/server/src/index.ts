import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { serve } from "@hono/node-server";
import { CocoBridge } from "./bridge.js";
import { loadAndStripEnv } from "./config.js";
import { ENV } from "./env.server.js";
import { createProviderController } from "./providers.js";
import { createHttpApp } from "./server.js";

async function ensureDataLayout(dataDir: string) {
  const brainDir = join(dataDir, "brain");
  const agentDir = join(brainDir, ".pi");
  const sessionsDir = join(agentDir, "sessions");
  const skillsDir = join(agentDir, "skills");
  const workspacesDir = join(dataDir, "workspaces");
  const inboxDir = join(workspacesDir, "inbox");
  const artifactsDir = join(workspacesDir, "artifacts");
  const reposDir = join(workspacesDir, "repos");
  const toolsBinDir = join(dataDir, "tools", "bin");
  // Keep OAuth auth.json outside brain/ so backups of brain/ never include tokens.
  const secretsDir = join(dataDir, "secrets");

  await Promise.all([
    mkdir(sessionsDir, { recursive: true }),
    mkdir(skillsDir, { recursive: true }),
    mkdir(inboxDir, { recursive: true }),
    mkdir(artifactsDir, { recursive: true }),
    mkdir(reposDir, { recursive: true }),
    mkdir(toolsBinDir, { recursive: true }),
    mkdir(secretsDir, { recursive: true, mode: 0o700 }),
  ]);
  await chmod(secretsDir, 0o700).catch(() => {});

  const agentsFile = join(brainDir, "AGENTS.md");
  if (!existsSync(agentsFile)) {
    await writeFile(
      agentsFile,
      [
        "# Coco",
        "",
        "You are Coco, a personal AI assistant running on the user's own infrastructure.",
        "- Keep long-term preferences and facts in `MEMORY.md`.",
        "- Store user deliverables in `/data/workspaces/artifacts` (or the local workspace's `artifacts/`).",
        "- Respond concisely and clearly in the user's language.",
        "",
      ].join("\n"),
      "utf8",
    );
  }

  const memoryFile = join(brainDir, "MEMORY.md");
  if (!existsSync(memoryFile)) {
    await writeFile(memoryFile, "# Memory\n\n_No saved memories yet._\n", "utf8");
  }

  return { brainDir, agentDir, sessionsDir, workspacesDir, inboxDir, secretsDir };
}

async function main() {
  const config = loadAndStripEnv(ENV, process.env);
  const dirs = await ensureDataLayout(config.dataDir);

  process.env.PI_CODING_AGENT_DIR = dirs.agentDir;

  const modelsPath = join(dirs.agentDir, "models.json");
  const authPath = join(dirs.secretsDir, "auth.json");
  const modelRuntime = await ModelRuntime.create({
    authPath,
    modelsPath: existsSync(modelsPath) ? modelsPath : null,
    refreshOnCreate: false,
  });

  // Register stripped env keys via setRuntimeApiKey so they stay in memory only.
  for (const [providerId, apiKey] of config.providerApiKeys.entries()) {
    await modelRuntime.setRuntimeApiKey(providerId, apiKey);
  }

  const bridge = await CocoBridge.create({
    workspaceDir: dirs.brainDir,
    agentDir: dirs.agentDir,
    sessionsDir: dirs.sessionsDir,
    modelRuntime,
    approvalTimeoutMs: config.approvalTimeoutMs,
  });

  const providers = createProviderController({
    modelRuntime,
    onProviderChanged: async (providerId) => {
      await bridge.syncModelAfterAuthChange(providerId);
    },
  });

  const app = createHttpApp({
    bridge,
    providers,
    accessToken: config.accessToken,
    inboxDir: dirs.inboxDir,
    webDistDir: config.webDistDir,
  });

  // Without COCO_ACCESS_TOKEN (allowed only outside production), bind to loopback only.
  const hostname = config.accessToken ? undefined : "127.0.0.1";
  const server = serve({ fetch: app.fetch, port: config.port, hostname }, (info) => {
    const displayHost = hostname ?? "localhost";
    console.log(`[coco] server listening on http://${displayHost}:${info.port}`);
    if (!config.accessToken) {
      console.log(
        `[coco] auth disabled (${config.nodeEnv} mode, bound to 127.0.0.1; set COCO_ACCESS_TOKEN to enable)`,
      );
    }
    console.log(`[coco] data dir: ${config.dataDir}`);
    const configuredIds = modelRuntime
      .getProviders()
      .filter((p) => modelRuntime.hasConfiguredAuth(p.id))
      .map((p) => p.id);
    console.log(`[coco] configured providers: ${configuredIds.join(", ") || "none"}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[coco] received ${signal}, shutting down...`);
    const forceTimer = setTimeout(() => {
      console.error("[coco] shutdown timed out, forcing exit");
      process.exit(1);
    }, config.shutdownTimeoutMs);
    forceTimer.unref?.();

    server.close();
    providers.dispose();
    await bridge.dispose();
    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("[coco] fatal startup error:", err);
  process.exit(1);
});
