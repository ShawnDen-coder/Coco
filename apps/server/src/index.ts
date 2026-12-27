import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CreateModelRuntimeOptions, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { serve } from "@hono/node-server";
import { CocoBridge } from "./bridge.js";
import { loadAndStripEnv } from "./config.js";
import { ENV } from "./env.server.js";
import { createHttpApp } from "./server.js";

type CredentialStore = NonNullable<CreateModelRuntimeOptions["credentials"]>;
type StoredCredential = NonNullable<Awaited<ReturnType<CredentialStore["read"]>>>;
type StoredCredentialInfo = Awaited<ReturnType<CredentialStore["list"]>>[number];

function createInMemoryCredentialStore(): CredentialStore {
  const store = new Map<string, StoredCredential>();

  return {
    async read(providerId) {
      return store.get(providerId);
    },
    async list() {
      const items: StoredCredentialInfo[] = [];
      for (const [providerId, cred] of store.entries()) {
        items.push({ providerId, type: cred.type });
      }
      return items;
    },
    async modify(providerId, fn) {
      const next = await fn(store.get(providerId));
      if (next === undefined) return store.get(providerId);
      store.set(providerId, next);
      return next;
    },
    async delete(providerId) {
      store.delete(providerId);
    },
  };
}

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

  await Promise.all([
    mkdir(sessionsDir, { recursive: true }),
    mkdir(skillsDir, { recursive: true }),
    mkdir(inboxDir, { recursive: true }),
    mkdir(artifactsDir, { recursive: true }),
    mkdir(reposDir, { recursive: true }),
    mkdir(toolsBinDir, { recursive: true }),
  ]);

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

  return { brainDir, agentDir, sessionsDir, workspacesDir, inboxDir };
}

async function main() {
  const config = loadAndStripEnv(ENV as unknown as Record<string, unknown>, process.env);
  const dirs = await ensureDataLayout(config.dataDir);

  process.env.PI_CODING_AGENT_DIR = dirs.agentDir;

  const modelsPath = join(dirs.agentDir, "models.json");
  const modelRuntime = await ModelRuntime.create({
    credentials: createInMemoryCredentialStore(),
    modelsPath: existsSync(modelsPath) ? modelsPath : null,
    refreshOnCreate: false,
  });

  // Register stripped env keys via setRuntimeApiKey so Pi's availability snapshot updates immediately.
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

  const app = createHttpApp({
    bridge,
    accessToken: config.accessToken,
    inboxDir: dirs.inboxDir,
    webDistDir: config.webDistDir,
  });

  const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`[coco] server listening on http://localhost:${info.port}`);
    console.log(`[coco] data dir: ${config.dataDir}`);
    console.log(
      `[coco] configured providers: ${[...config.providerApiKeys.keys()].join(", ") || "none"}`,
    );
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
