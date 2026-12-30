import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { serve } from "@hono/node-server";
import { CocoBridge } from "./bridge.js";
import { loadAndStripEnv } from "./config.js";
import { createPersistentApprovalStore, createStandingGrantStore } from "./domain/approvals.js";
import { createAuditLogger } from "./domain/audit.js";
import { createAuthPortFromConfig } from "./domain/auth.js";
import { createChangeSetEngine } from "./domain/changesets.js";
import { createConnectorRegistry } from "./domain/connector-registry.js";
import { createContextReceiptStore } from "./domain/context-receipts.js";
import {
  createCompositeCredentialPort,
  createServerSecretCredentialPort,
} from "./domain/credentials.js";
import { createDataSnapshotStore } from "./domain/data-snapshots.js";
import { createDatasetStore } from "./domain/datasets.js";
import { createExtensionRegistry } from "./domain/extensions.js";
import { createFindingStore } from "./domain/findings.js";
import { createMaintenanceWorker } from "./domain/maintenance.js";
import { createOperationRegistry } from "./domain/operations.js";
import {
  discoverAndActivatePlugins,
  type PluginDiscoveryIssue,
} from "./domain/plugin-discovery.js";
import { createPluginHost, type PluginHost } from "./domain/plugin-loader.js";
import { createPluginManager, type PluginManager } from "./domain/plugin-manager.js";
import { createScheduledOperationResolver } from "./domain/scheduled-operations.js";
import { createScheduler } from "./domain/scheduler.js";
import { openDomainDb } from "./domain/storage/db.js";
import { acquireInstanceLock } from "./domain/storage/lock.js";
import { createUiActionRegistry } from "./domain/ui-actions.js";
import { ENV } from "./env.server.js";
import { logError, logInfo } from "./logger.js";
import { ALLOWED_PROVIDER_ID, createProviderController } from "./providers.js";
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
  const backupsDir = join(dataDir, "backups");
  const snapshotsDir = join(dataDir, "snapshots");
  const pluginsDir = join(dataDir, "plugins");
  const pluginStateDir = join(dataDir, "plugin-state");
  // Keep OAuth auth.json outside brain/ so backups of brain/ never include tokens.
  const secretsDir = join(dataDir, "secrets");

  await Promise.all([
    mkdir(sessionsDir, { recursive: true }),
    mkdir(skillsDir, { recursive: true }),
    mkdir(inboxDir, { recursive: true }),
    mkdir(artifactsDir, { recursive: true }),
    mkdir(reposDir, { recursive: true }),
    mkdir(toolsBinDir, { recursive: true }),
    mkdir(backupsDir, { recursive: true }),
    mkdir(snapshotsDir, { recursive: true }),
    mkdir(pluginsDir, { recursive: true }),
    mkdir(pluginStateDir, { recursive: true }),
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

  return {
    brainDir,
    agentDir,
    sessionsDir,
    workspacesDir,
    inboxDir,
    backupsDir,
    snapshotsDir,
    pluginsDir,
    pluginStateDir,
    secretsDir,
  };
}

async function main() {
  const config = loadAndStripEnv(ENV, process.env);
  const dirs = await ensureDataLayout(config.dataDir);
  const instanceLock = acquireInstanceLock(config.dataDir);

  let domainDb: Awaited<ReturnType<typeof openDomainDb>> | undefined;
  let pluginHost: PluginHost | undefined;
  let pluginManager: PluginManager | undefined;
  let pluginIssues: PluginDiscoveryIssue[] = [];
  let scheduler: ReturnType<typeof createScheduler> | undefined;
  let maintenance: ReturnType<typeof createMaintenanceWorker> | undefined;
  let bridge: CocoBridge | undefined;
  let providers: ReturnType<typeof createProviderController> | undefined;
  let server: ReturnType<typeof serve> | undefined;
  let draining = false;

  try {
    domainDb = await openDomainDb({
      dbPath: join(config.dataDir, "coco.sqlite"),
      backupDir: dirs.backupsDir,
    });
    const audit = createAuditLogger(domainDb);
    const authPort = createAuthPortFromConfig({
      mode: config.authMode,
      accessToken: config.accessToken,
      trustedUserHeader: config.authUserHeader,
      trustedNameHeader: config.authNameHeader,
      trustedRolesHeader: config.authRolesHeader,
    });
    const credentialPort = createCompositeCredentialPort([
      createServerSecretCredentialPort(new Map()),
    ]);
    const connectors = createConnectorRegistry({ credentialPort });
    const datasets = createDatasetStore(domainDb);
    const operations = createOperationRegistry();
    const approvals = createPersistentApprovalStore(domainDb, { audit });
    const grants = createStandingGrantStore(domainDb, { audit });
    const changesets = createChangeSetEngine(domainDb, { approvals, audit });
    const findings = createFindingStore(domainDb, { audit });
    const extensions = createExtensionRegistry(domainDb, { datasets, operations, audit });
    const dataSnapshots = createDataSnapshotStore(domainDb, { snapshotsDir: dirs.snapshotsDir });
    const contextReceipts = createContextReceiptStore(domainDb);
    const uiActions = createUiActionRegistry(domainDb, {
      operations,
      changesets,
      approvals,
      receipts: contextReceipts,
      onStateChanged: (state) => bridge?.emitUiActionUpdated(state),
      onEntitiesInvalidated: (event) => bridge?.emitEntityInvalidated(event),
    });
    pluginHost = createPluginHost({
      operations,
      connectors,
      uiActions,
      audit,
      pluginStateRootDir: dirs.pluginStateDir,
      // Fail closed: allow only explicitly configured commands and outbound URL prefixes.
      policy: {
        allow: [
          ...config.pluginAllowedCommands.map((command) => ({ command })),
          ...config.pluginAllowedUrls.map((urlPrefix) => ({ urlPrefix })),
        ],
      },
    });
    pluginManager = createPluginManager({
      dataDir: config.dataDir,
      pluginsRootDir: dirs.pluginsDir,
      catalogDirs: [config.pluginCatalogDir ?? resolve(import.meta.dirname, "../../../packages")],
      host: pluginHost,
      audit,
    });
    const discovered = await discoverAndActivatePlugins({
      dataDir: config.dataDir,
      pluginsRootDir: dirs.pluginsDir,
      host: pluginHost,
      loadDisabled: true,
    });
    pluginIssues = discovered.issues;
    if (
      discovered.loaded.length > 0 ||
      discovered.issues.length > 0 ||
      discovered.skillPaths.length > 0
    ) {
      logInfo(
        `plugins loaded=${discovered.loaded.length}, skills=${discovered.skillPaths.length}, issues=${discovered.issues.length}`,
      );
    }
    scheduler = createScheduler({
      domainDb,
      audit,
      grants,
      resolveOperation: createScheduledOperationResolver({ operations, approvals, grants }),
    });
    maintenance = createMaintenanceWorker({
      domainDb,
      approvals,
      dataSnapshots,
      snapshotsDir: dirs.snapshotsDir,
    });

    const abortedStaging = datasets.recoverStaleStaging();
    const recoveredRuns = scheduler.recoverOnStartup();
    const recoveredChangeSets = changesets.recoverOnStartup();
    const recoveredUiActions = uiActions.recoverOnStartup();
    const swept = maintenance.runOnce();
    if (
      abortedStaging > 0 ||
      recoveredRuns.abortedReadOnly > 0 ||
      recoveredRuns.interruptedUnknown > 0 ||
      recoveredChangeSets.unknownSteps > 0 ||
      recoveredUiActions > 0 ||
      swept.expiredApprovals > 0 ||
      swept.cleanedSnapshots > 0
    ) {
      logInfo(
        `recovered staging=${abortedStaging}, abortedReadOnly=${recoveredRuns.abortedReadOnly}, interruptedUnknown=${recoveredRuns.interruptedUnknown}, unknownSteps=${recoveredChangeSets.unknownSteps}, unknownUiActions=${recoveredUiActions}, expiredApprovals=${swept.expiredApprovals}, cleanedSnapshots=${swept.cleanedSnapshots}`,
      );
    }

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

    bridge = await CocoBridge.create({
      workspaceDir: dirs.brainDir,
      agentDir: dirs.agentDir,
      sessionsDir: dirs.sessionsDir,
      inboxDir: dirs.inboxDir,
      modelRuntime,
      approvalTimeoutMs: config.approvalTimeoutMs,
      domainDb,
      dataSnapshots,
      contextReceipts,
      audit,
      approvals,
      grants,
      extensions,
      operations,
      pluginHost,
      authMode: config.authMode === "team_trusted_header" ? "team" : "local",
      additionalSkillPaths: discovered.skillPaths,
    });

    providers = createProviderController({
      modelRuntime,
      onProviderChanged: async (providerId) => {
        await bridge?.syncModelAfterAuthChange(providerId);
      },
    });

    const app = createHttpApp({
      bridge,
      providers,
      accessToken: config.accessToken,
      authPort,
      audit,
      connectors,
      datasets,
      scheduler,
      approvals,
      grants,
      changesets,
      findings,
      extensions,
      pluginHost,
      pluginManager,
      pluginIssues,
      operations,
      dataSnapshots,
      uiActions,
      isDraining: () => draining,
      inboxDir: dirs.inboxDir,
      webDistDir: config.webDistDir,
    });

    // Without auth credentials in local mode (allowed only outside production), bind to loopback only.
    const hostname = config.authMode === "local" && !config.accessToken ? "127.0.0.1" : undefined;
    server = serve({ fetch: app.fetch, port: config.port, hostname }, (info) => {
      const displayHost = hostname ?? "localhost";
      logInfo(`server listening on http://${displayHost}:${info.port}`);
      logInfo(`auth mode: ${authPort.mode}`);
      if (config.authMode === "local" && !config.accessToken) {
        logInfo(
          `auth disabled (${config.nodeEnv} mode, bound to 127.0.0.1; set COCO_ACCESS_TOKEN to enable)`,
        );
      }
      logInfo(`data dir: ${config.dataDir}`);
      const configured = modelRuntime.hasConfiguredAuth(ALLOWED_PROVIDER_ID);
      logInfo(`configured providers: ${configured ? ALLOWED_PROVIDER_ID : "none"}`);
    });
    scheduler.start();
    maintenance.start();
  } catch (err) {
    maintenance?.stop();
    await scheduler?.stop().catch(() => {});
    for (const activePlugin of pluginHost?.listActivated() ?? []) {
      pluginHost?.deactivate(activePlugin.name);
    }
    providers?.dispose();
    await bridge?.dispose().catch(() => {});
    domainDb?.close();
    instanceLock.release();
    throw err;
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    draining = true;
    logInfo(`received ${signal}, draining and shutting down...`);
    const forceTimer = setTimeout(() => {
      logError("shutdown timed out, forcing exit");
      domainDb?.close();
      instanceLock.release();
      process.exit(1);
    }, config.shutdownTimeoutMs);
    forceTimer.unref?.();

    // Stage 1: stop background maintenance and scheduler dispatch.
    maintenance?.stop();
    await scheduler?.stop();
    // Stage 2: dispose session runtime (ending SSE generators) and force-close keep-alive sockets
    // before awaiting server.close() so open SSE streams never stall shutdown until timeout.
    for (const activePlugin of pluginHost?.listActivated() ?? []) {
      pluginHost?.deactivate(activePlugin.name);
    }
    providers?.dispose();
    await bridge?.dispose();
    if (
      server &&
      "closeAllConnections" in server &&
      typeof server.closeAllConnections === "function"
    ) {
      server.closeAllConnections();
    }
    // Stage 3: stop accepting new HTTP connections and await socket drain.
    await new Promise<void>((resolveClose) => {
      if (!server) {
        resolveClose();
        return;
      }
      server.close(() => resolveClose());
    });
    // Stage 4: checkpoint WAL, close SQLite, and release exclusive instance lock.
    domainDb?.close();
    instanceLock.release();
    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  logError("fatal startup error:", err);
  process.exit(1);
});
