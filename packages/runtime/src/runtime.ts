import { randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { PluginDiscovery } from "@coco/plugin-sdk";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { CocoBridge } from "./bridge.js";
import { createChatGPTAccess } from "./chatgpt.js";
import { type RuntimeConfig, stripSecrets } from "./config.js";
import { createPersistentApprovalStore, createStandingGrantStore } from "./domain/approvals.js";
import { createAuditLogger } from "./domain/audit.js";
import { localPrincipal } from "./domain/auth.js";
import { createChangeSetEngine } from "./domain/changesets.js";
import { createConnectorRegistry } from "./domain/connector-registry.js";
import { createContextReceiptStore } from "./domain/context-receipts.js";
import { createServerSecretCredentialPort } from "./domain/credentials.js";
import { createDataSnapshotStore } from "./domain/data-snapshots.js";
import { createDatasetStore } from "./domain/datasets.js";
import { resolveDesktopOwner } from "./domain/desktop-owner.js";
import { createExtensionRegistry } from "./domain/extensions.js";
import { createFindingStore } from "./domain/findings.js";
import { createMaintenanceWorker } from "./domain/maintenance.js";
import {
  createUserMcpHooksConfigStore,
  type UserMcpHooksConfigStore,
} from "./domain/mcp-config-store.js";
import { createMcpHost, type McpHost } from "./domain/mcp-host.js";
import { createMcpPolicyStore, type McpPolicyStore } from "./domain/mcp-policy.js";
import { createOperationRegistry } from "./domain/operations.js";
import { createPluginConnections } from "./domain/plugin-connections.js";
import {
  discoverAndActivatePlugins,
  type PluginDiscoveryIssue,
} from "./domain/plugin-discovery.js";
import { createPluginHooksRegistry, type PluginHooksRegistry } from "./domain/plugin-hooks.js";
import { createPluginHost, type PluginHost } from "./domain/plugin-loader.js";
import { createPluginManager, type PluginManager } from "./domain/plugin-manager.js";
import { pluginSkillPaths } from "./domain/plugin-skills.js";
import { createResourceRuntime } from "./domain/resources.js";
import { createScheduler } from "./domain/scheduler.js";
import { openDomainDb } from "./domain/storage/db.js";
import { acquireInstanceLock } from "./domain/storage/lock.js";
import type { UiActionRegistryOptions } from "./domain/ui-actions.js";
import { createUiActionRegistry } from "./domain/ui-actions.js";
import { logDiagnostic } from "./logger.js";
import { createProviderController, type SaveKey } from "./providers.js";
import { createScheduledPromptExecutor } from "./scheduled-prompts.js";

async function ensureDataLayout(dataDir: string) {
  const brainDir = join(dataDir, "brain");
  const agentDir = join(dataDir, "agent");
  const previousDir = join(brainDir, ".pi");
  // The caller holds the profile lock. Only move Coco's own former agent directory.
  for (const path of [brainDir, previousDir, agentDir, join(dataDir, "secrets")]) {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory())
      throw new Error(`Coco 配置目录不能是链接或普通文件：${path}`);
  }
  const migrating = existsSync(previousDir);
  if (migrating && existsSync(agentDir)) {
    throw new Error(
      "新旧 Coco Agent 目录同时存在，不能自动合并。请备份后检查 agent 和 brain/.pi。",
    );
  }
  for (const child of ["sessions", "skills", "extensions", "bin"]) {
    const entry = lstatSync(join(migrating ? previousDir : agentDir, child), {
      throwIfNoEntry: false,
    });
    if (entry && !entry.isDirectory()) throw new Error(`Coco Agent 子目录无效：${child}`);
  }
  if (migrating) await rename(previousDir, agentDir);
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
    mkdir(brainDir, { recursive: true }),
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

  const agentsFile = join(dataDir, "AGENTS.md");
  if (!existsSync(agentsFile) && !existsSync(join(brainDir, "AGENTS.md"))) {
    await writeFile(
      agentsFile,
      [
        "# Coco",
        "",
        "You are Coco, a personal AI assistant running on the user's own infrastructure.",
        "- Keep long-term preferences and facts in `MEMORY.md`.",
        "- Store user deliverables in the local workspace artifacts directory.",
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
    agentsFile,
    skillsDir,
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

function createPluginComponents(
  skillsDir: string,
  pluginIssues: PluginDiscoveryIssue[],
  pluginHooks: PluginHooksRegistry,
  mcpHost: McpHost,
) {
  const pluginHints = new Map<string, PluginDiscovery>();
  const skillsByPlugin = new Map<string, string[]>();
  // Pi's loader retains this array across reloads; keep the personal directory
  // first and replace the enabled plugin paths in place.
  const skillPaths: string[] = [skillsDir];
  let skillRevision = 0;
  // RPC contexts retain this array by reference. A package recovery must not
  // erase independent component failures, or vice versa.
  const clearIssues = (name: string, scope: "package" | "component") => {
    for (let i = pluginIssues.length - 1; i >= 0; i--) {
      const issue = pluginIssues[i];
      if (issue?.name === name && (issue.component ? "component" : "package") === scope)
        pluginIssues.splice(i, 1);
    }
  };
  const callbacks: Pick<
    Parameters<typeof createPluginManager>[0],
    "onPackageIssueChanged" | "onComponentsChanged"
  > = {
    onPackageIssueChanged: ({ name, version }, error) => {
      clearIssues(name, "package");
      if (error !== undefined)
        pluginIssues.push({ name, version, reason: "load_error", message: error });
    },
    onComponentsChanged: async (name, plugin) => {
      if (plugin?.manifest.discovery) pluginHints.set(name, plugin.manifest.discovery);
      else pluginHints.delete(name);
      pluginHooks.unregisterPlugin(name);
      const closed = mcpHost.deactivatePlugin(name);
      const previous = skillsByPlugin.delete(name);
      clearIssues(name, "component");
      const paths = plugin ? pluginSkillPaths(plugin.pluginDir, plugin.manifest) : [];
      if (paths.length) skillsByPlugin.set(name, paths);
      if (paths.length || previous) {
        skillRevision++;
        skillPaths.splice(1, skillPaths.length - 1, ...[...skillsByPlugin.values()].flat());
      }
      if (!plugin) {
        await closed;
        return;
      }
      const report = (component: "Hooks" | "MCP", error: unknown) => {
        pluginIssues.push({
          name,
          component,
          version: plugin.manifest.version,
          reason: "load_error",
          message: `Portable ${component}: ${error instanceof Error ? error.message : String(error)}`,
        });
      };
      try {
        pluginHooks.registerPlugin(name, plugin.pluginDir);
      } catch (err) {
        report("Hooks", err);
      }
      await Promise.all([
        closed,
        mcpHost.activatePlugin(name, plugin.pluginDir).catch((err) => report("MCP", err)),
      ]);
    },
  };
  return {
    callbacks,
    skills: {
      additionalSkillPaths: skillPaths,
      pluginHints,
      skillOwner(filePath: string) {
        for (const [owner, roots] of skillsByPlugin) {
          if (roots.some((root) => isInsideRoot(root, filePath))) return owner;
        }
        return undefined;
      },
      getSkillRevision: () => skillRevision,
    },
  };
}
export async function createCocoRuntime(config: RuntimeConfig, saveKey?: SaveKey) {
  const instanceLock = acquireInstanceLock(config.dataDir);
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  let modelRuntime: ModelRuntime | undefined;
  let domainDb: Awaited<ReturnType<typeof openDomainDb>> | undefined;
  let pluginHost: PluginHost | undefined;
  let pluginManager: PluginManager | undefined;
  let mcpHost: McpHost | undefined;
  let mcpPolicy: McpPolicyStore | undefined;
  let mcpUserConfig: UserMcpHooksConfigStore | undefined;
  let pluginHooks: PluginHooksRegistry | undefined;
  let stopPluginWatcher: (() => Promise<void>) | undefined;
  const pluginIssues: PluginDiscoveryIssue[] = [];
  let scheduler: ReturnType<typeof createScheduler> | undefined;
  let maintenance: ReturnType<typeof createMaintenanceWorker> | undefined;
  let bridge: CocoBridge | undefined;
  let providers: ReturnType<typeof createProviderController> | undefined;

  let stopping: Promise<void> | undefined;
  async function dispose() {
    try {
      maintenance?.stop();
      await stopPluginWatcher?.();
      await scheduler?.stop().catch(() => {});
      await providers?.dispose();
      if (bridge) await bridge.dispose().catch(() => {});
      else await modelRuntime?.dispose().catch(() => {});
      await mcpHost?.closeAll().catch(() => {});
      for (const plugin of pluginHost?.listActivated() ?? []) pluginHost?.deactivate(plugin.name);
    } finally {
      try {
        domainDb?.close();
      } finally {
        if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
        else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
        instanceLock.release();
      }
    }
  }
  const stop = () => (stopping ??= dispose());
  try {
    const dirs = await ensureDataLayout(config.dataDir);
    // SDK shell/tool discovery uses getAgentDir() even with an explicit session
    // agentDir. Pin that fallback in Coco's dedicated utility process too.
    process.env.PI_CODING_AGENT_DIR = dirs.agentDir;
    domainDb = await openDomainDb({
      dbPath: join(config.dataDir, "coco.sqlite"),
      backupDir: dirs.backupsDir,
    });
    const audit = createAuditLogger(domainDb);
    const principal = localPrincipal(resolveDesktopOwner(domainDb));
    const credentialPort = createServerSecretCredentialPort(new Map());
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
    const actionOptions: UiActionRegistryOptions = {
      operations,
      changesets,
      approvals,
      receipts: contextReceipts,
      onStateChanged: (state) => bridge?.emitUiActionUpdated(state),
      onEntitiesInvalidated: (event) => bridge?.emitEntityInvalidated(event),
    };
    const uiActions = createUiActionRegistry(domainDb, actionOptions);
    const resources = createResourceRuntime(domainDb, {
      ...actionOptions,
      operations,
      dataSnapshots,
    });
    const pluginRunPolicy = {
      allow: [
        ...config.pluginAllowedCommands.map((command) => ({ command })),
        ...config.pluginAllowedUrls.map((urlPrefix) => ({ urlPrefix })),
      ],
    };
    mcpPolicy = createMcpPolicyStore(domainDb);
    mcpUserConfig = createUserMcpHooksConfigStore(domainDb);
    mcpHost = createMcpHost({
      pluginStateRootDir: dirs.pluginStateDir,
      policy: pluginRunPolicy,
      audit,
      stripEnv: stripSecrets,
    });
    pluginHooks = createPluginHooksRegistry({
      pluginStateRootDir: dirs.pluginStateDir,
      policy: pluginRunPolicy,
      audit,
      stripEnv: stripSecrets,
    });
    pluginHooks.setUserRules(mcpUserConfig.listUserHooks());
    const connections = config.pluginCipher
      ? createPluginConnections(domainDb, config.pluginCipher)
      : undefined;
    pluginHost = createPluginHost({
      connections,
      operations,
      resources,
      connectors,
      uiActions,
      audit,
      pluginStateRootDir: dirs.pluginStateDir,
      stripEnv: stripSecrets,
      // Fail closed: allow only explicitly configured commands and outbound URL prefixes.
      policy: pluginRunPolicy,
    });
    const components = createPluginComponents(dirs.skillsDir, pluginIssues, pluginHooks, mcpHost);
    pluginManager = createPluginManager({
      onRemove: (name) => {
        connections?.remove(name);
        pluginHost?.cleanupCliTools(name);
      },
      ...components.callbacks,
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
    pluginIssues.push(...discovered.issues);
    for (const plugin of discovered.pluginDirs) await pluginManager.syncComponents(plugin.name);
    for (const userServer of mcpUserConfig.listUserServers()) {
      try {
        await mcpHost.activateUserServer(userServer.name, userServer.config, userServer.enabled);
      } catch (err) {
        pluginIssues.push({
          name: `user/${userServer.name}`,
          version: "0.0.0",
          reason: "load_error",
          message: `User MCP init failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    if (config.onDevelopmentPluginsChanged) {
      stopPluginWatcher = await pluginManager.watchDevelopmentPlugins(
        config.onDevelopmentPluginsChanged,
      );
    }
    if (
      discovered.loaded.length > 0 ||
      discovered.issues.length > 0 ||
      discovered.skillPaths.length > 0
    ) {
      logDiagnostic("plugins.discovered", {
        plugins: discovered.loaded.length,
        skills: discovered.skillPaths.length,
        issues: discovered.issues.length,
      });
    }
    scheduler = createScheduler({
      domainDb,
      audit,
    });
    maintenance = createMaintenanceWorker({
      domainDb,
      sweepResources: resources.sweep,
      approvals,
      dataSnapshots,
      snapshotsDir: dirs.snapshotsDir,
      backupsDir: dirs.backupsDir,
    });

    const abortedStaging = datasets.recoverStaleStaging();
    const recoveredRuns = scheduler.recoverOnStartup();
    const recoveredChangeSets = changesets.recoverOnStartup();
    const recoveredUiActions = uiActions.recoverOnStartup();
    const swept = maintenance.runOnce();
    if (
      abortedStaging > 0 ||
      recoveredRuns.interruptedUnknown > 0 ||
      recoveredChangeSets.unknownSteps > 0 ||
      recoveredUiActions > 0 ||
      swept.expiredApprovals > 0 ||
      swept.cleanedSnapshots > 0
    ) {
      logDiagnostic("runtime.recovered", {
        abortedStaging,
        interruptedUnknown: recoveredRuns.interruptedUnknown,
        unknownSteps: recoveredChangeSets.unknownSteps,
        unknownUiActions: recoveredUiActions,
        expiredApprovals: swept.expiredApprovals,
        cleanedSnapshots: swept.cleanedSnapshots,
      });
    }

    const chatgpt = saveKey
      ? createChatGPTAccess(config.chatGPTProfile, (state) => saveKey("chatgpt", state, "profile"))
      : undefined;
    delete config.chatGPTProfile;
    modelRuntime = await ModelRuntime.create({
      credentials: chatgpt?.credentials,
      authPath: chatgpt ? undefined : join(dirs.secretsDir, "auth.json"),
      modelsPath: null,
      refreshOnCreate: false,
    });

    if (chatgpt?.active) await modelRuntime.refresh({ providers: ["openai"], allowNetwork: false });

    // Only explicitly registered credentials become desktop connections.
    const initialConnectionIds = new Map<string, string>();
    for (const [providerId, apiKey] of config.providerApiKeys.entries()) {
      await modelRuntime.setRuntimeApiKey(providerId, apiKey);
      initialConnectionIds.set(
        providerId,
        config.providerConnectionIds?.get(providerId) ?? randomUUID(),
      );
    }

    providers = createProviderController({
      modelRuntime,
      saveKey,
      initialConnectionIds,
      gatewayConnections: config.gatewayConnections,
      chatgpt,
      openAuthorizationUrl: config.openAuthorizationUrl,
      isInUse: (id) => bridge?.isProviderInUse(id) ?? false,
    });
    await providers.initGateways();
    bridge = await CocoBridge.create({
      providers,
      workspaceDir: dirs.brainDir,
      profileInstructions: dirs.agentsFile,
      agentDir: dirs.agentDir,
      sessionsDir: dirs.sessionsDir,
      inboxDir: dirs.inboxDir,
      modelRuntime,
      approvalTimeoutMs: config.approvalTimeoutMs,
      domainDb,
      dataSnapshots,
      contextReceipts,
      resources,
      audit,
      approvals,
      grants,
      changesets,
      scheduler,
      ownerActorId: principal.actorId,
      extensions,
      operations,
      pluginHost,
      mcpHost,
      mcpPolicy,
      pluginHooks,
      ...components.skills,
    });
    scheduler.setPromptExecutor(createScheduledPromptExecutor(() => bridge));

    let started = false;
    return {
      services: {
        bridge,
        providers,
        principal,
        inboxDir: dirs.inboxDir,
        dataDir: config.dataDir,
        secretsDir: dirs.secretsDir,
        pluginStateRootDir: dirs.pluginStateDir,
        domainDb,
        folders: bridge.folderStore,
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
        mcpHost,
        mcpPolicy,
        mcpUserConfig,
        pluginHooks,
        operations,
        dataSnapshots,
        resources,
        uiActions,
      },
      inboxDir: dirs.inboxDir,
      start() {
        if (stopping) throw new Error("Cannot restart a stopped runtime");
        if (started) return;
        started = true;
        scheduler?.start();
        maintenance?.start();
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
export type CocoRuntime = Awaited<ReturnType<typeof createCocoRuntime>>;
