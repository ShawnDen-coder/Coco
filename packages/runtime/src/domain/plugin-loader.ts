import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RuntimePluginDeclarationBuilder, RuntimePluginFacet } from "@coco/plugin-sdk/runtime";
import type { ConnectorDescriptor } from "../connectors/types.js";
import { AppError } from "../errors.js";
import {
  OPENUI_CORE_COMPONENTS,
  type OpenUIComponentCatalogEntry,
  OpenUIComponentSpecSchema,
} from "../genui/catalog.js";
import { nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import type { Principal, UserPrincipal } from "./auth.js";
import type { ConnectorRegistry } from "./connector-registry.js";
import type { OperationDefinition, OperationRegistry } from "./operations.js";
import {
  type CliInstallResult,
  cleanupPluginCliTools,
  createPluginCliInstaller,
} from "./plugin-cli-installer.js";
import type { createPluginConnections } from "./plugin-connections.js";
import {
  evaluateRunPolicy,
  isReservedPluginName,
  type PluginManifest,
  PluginManifestSchema,
  parsePluginManifest,
  type RunPolicy,
  type RunTarget,
} from "./plugin-manifest.js";
import { pluginStatePath } from "./plugin-paths.js";
import type { ResourceRuntime } from "./resources.js";
import type { UiActionHandlerDef, UiActionRegistry } from "./ui-actions.js";

/**
 * Server-side plugin facet following the rule: "A factory only declares; host activates."
 * Plugins never mutate global registries directly.
 */
export type ServerPluginDeclarationBuilder = RuntimePluginDeclarationBuilder<
  Principal,
  UserPrincipal
>;
export type ServerPluginFacet = RuntimePluginFacet<Principal, UserPrincipal>;

export interface ActivatedPluginRecord {
  name: string;
  version: string;
  title: string;
  discovery?: PluginManifest["discovery"];
  description?: string;
  operationCount: number;
  connectorCount: number;
  uiActionCount: number;
  runTargets: RunTarget[];
  activatedAt: string;
}

export interface PluginHostOptions {
  connections?: ReturnType<typeof createPluginConnections>;
  operations: OperationRegistry;
  resources?: Pick<ResourceRuntime, "registry" | "unregister">;
  connectors?: ConnectorRegistry;
  uiActions?: UiActionRegistry;
  policy?: RunPolicy;
  audit?: AuditLogger;
  /** Optional writable root directory for plugin runtime state (kept outside `plugins/` checksums). */
  pluginStateRootDir?: string;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
}

export interface PluginHost {
  loadManifestFromDir(pluginDir: string, options?: { allowReserved?: boolean }): PluginManifest;
  getManifest(pluginName: string): PluginManifest | undefined;
  installCliDependency(
    pluginName: string,
    dependencyId: string,
    options?: { actorId?: string; signal?: AbortSignal },
  ): Promise<CliInstallResult>;
  cleanupCliTools(pluginName: string): void;
  activate(
    manifest: PluginManifest,
    facet: ServerPluginFacet,
    options?: { allowReserved?: boolean },
  ): ActivatedPluginRecord;
  registerLoaded(
    manifest: PluginManifest,
    facet: ServerPluginFacet,
    options?: { allowReserved?: boolean; enabled?: boolean; checksum?: string },
  ): { loaded: true; activated: ActivatedPluginRecord | null };
  setEnabled(pluginName: string, enabled: boolean): boolean;
  unload(pluginName: string): boolean;
  deactivate(pluginName: string): boolean;
  isLoaded(pluginName: string): boolean;
  listActivated(): ActivatedPluginRecord[];
  listOpenUIComponents(): OpenUIComponentCatalogEntry[];
  ownsOperation(pluginName: string, operationId: string): boolean;
}

interface LoadedPluginEntry {
  manifest: PluginManifest;
  facet: ServerPluginFacet;
  checksum?: string;
  allowReserved?: boolean;
}

interface DeclaredFacetItems {
  activation: symbol;
  resources: unknown[];
  providers: unknown[];
  operations: OperationDefinition[];
  connectors: ConnectorDescriptor[];
  uiActions: UiActionHandlerDef[];
  openuiComponents: OpenUIComponentCatalogEntry[];
  runTargets: RunTarget[];
  disposers: Array<() => void>;
}

export function createPluginHost(options: PluginHostOptions): PluginHost {
  const cliInstaller = options.pluginStateRootDir
    ? createPluginCliInstaller({
        pluginStateRootDir: options.pluginStateRootDir,
        stripEnv: options.stripEnv,
        audit: options.audit,
      })
    : null;
  const loaded = new Map<string, LoadedPluginEntry>();
  const active = new Map<
    string,
    {
      record: ActivatedPluginRecord;
      manifest: PluginManifest;
      activation: symbol;
      openuiComponents: OpenUIComponentCatalogEntry[];
      disposers: Array<() => void>;
    }
  >();

  const cleanupOwned = (pluginName: string, disposers: Array<() => void>) => {
    // Busy connectors can refuse teardown. Check them before removing other capabilities.
    options.connectors?.unregisterByOwner(pluginName);
    options.resources?.unregister(pluginName);
    options.uiActions?.unregisterByOwner(pluginName);
    options.operations.unregisterByOwner(pluginName);
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Dispose hooks run best-effort during rollback/teardown.
      }
    }
  };

  const validateAndCollect = (
    manifestInput: PluginManifest,
    facet: ServerPluginFacet,
    actOpts?: { allowReserved?: boolean; checksum?: string },
  ): { manifest: PluginManifest; declared: DeclaredFacetItems } => {
    const parsed = PluginManifestSchema.safeParse(manifestInput);
    if (!parsed.success) {
      throw new AppError("BAD_REQUEST", `Invalid PluginManifest: ${parsed.error.message}`);
    }
    const manifest = parsed.data;
    if (!actOpts?.allowReserved && isReservedPluginName(manifest.name)) {
      throw new AppError("BAD_REQUEST", `Plugin name "${manifest.name}" uses a reserved prefix`);
    }
    if (facet.name !== manifest.name || facet.version !== manifest.version) {
      throw new AppError(
        "CONFLICT",
        `Plugin facet (${facet.name}@${facet.version}) does not match manifest (${manifest.name}@${manifest.version})`,
      );
    }

    const declared: DeclaredFacetItems = {
      activation: Symbol(manifest.name),
      resources: [],
      providers: [],
      operations: [],
      connectors: [],
      uiActions: [],
      openuiComponents: [],
      runTargets: [],
      disposers: [],
    };

    // Collect manifest-declared permissions alongside facet-declared runtime targets.
    for (const url of manifest.permissions?.outboundUrls ?? []) {
      declared.runTargets.push({ kind: "url", url });
    }
    for (const executable of manifest.permissions?.commands ?? []) {
      declared.runTargets.push({ kind: "command", executable });
    }

    const pluginStateDir = options.pluginStateRootDir
      ? pluginStatePath(options.pluginStateRootDir, manifest.name)
      : undefined;
    if (pluginStateDir) {
      mkdirSync(pluginStateDir, { recursive: true });
    }

    facet.declare({
      connection: actOpts?.checksum
        ? options.connections?.forActivation(
            manifest.name,
            actOpts.checksum,
            () => active.get(manifest.name)?.activation === declared.activation,
          )
        : undefined,
      stateDir: pluginStateDir,
      resourceProvider: options.resources
        ? (spec) => {
            declared.providers.push(spec);
          }
        : undefined,
      resource: options.resources
        ? (spec) => {
            declared.resources.push(spec);
          }
        : undefined,
      operation: (def) => declared.operations.push(def as OperationDefinition),
      connector: (descriptor) => declared.connectors.push(descriptor),
      uiAction: (def) => declared.uiActions.push(def as UiActionHandlerDef),
      openuiComponent: (spec) => {
        const parsedSpec = OpenUIComponentSpecSchema.safeParse(spec);
        if (!parsedSpec.success) {
          throw new AppError(
            "BAD_REQUEST",
            `Invalid OpenUI component spec from plugin "${manifest.name}": ${parsedSpec.error.message}`,
          );
        }
        if (parsedSpec.data.name in OPENUI_CORE_COMPONENTS) {
          throw new AppError(
            "CONFLICT",
            `Plugin "${manifest.name}" cannot override built-in OpenUI component "${parsedSpec.data.name}"`,
          );
        }
        declared.openuiComponents.push({ ...parsedSpec.data, ownerId: manifest.name });
      },
      runsOf: (target) => declared.runTargets.push(target),
      onDispose: (fn) => declared.disposers.push(fn),
    });

    for (const target of declared.runTargets) {
      const check = evaluateRunPolicy(target, options.policy);
      if (!check.allowed) {
        throw new AppError("UNAUTHORIZED", check.reason ?? "Plugin run target denied");
      }
    }

    if (declared.connectors.length > 0 && !options.connectors) {
      throw new AppError("INTERNAL", "ConnectorRegistry is required to activate connectors");
    }
    if (declared.uiActions.length > 0 && !options.uiActions) {
      throw new AppError("INTERNAL", "UiActionRegistry is required to activate UI actions");
    }

    return { manifest, declared };
  };

  const activateDeclared = (
    manifest: PluginManifest,
    declared: DeclaredFacetItems,
  ): ActivatedPluginRecord => {
    const operationIds = new Set<string>();
    for (const { operationId } of declared.operations) {
      if (
        operationIds.has(operationId) ||
        options.operations.get(operationId) ||
        options.resources?.registry.hasPrivateOperation(operationId)
      ) {
        throw new AppError("CONFLICT", `Operation "${operationId}" is already registered`);
      }
      operationIds.add(operationId);
    }
    const existingNames = new Set(
      [...active.values()].flatMap((entry) => entry.openuiComponents).map((comp) => comp.name),
    );
    const seenInPlugin = new Set<string>();
    for (const comp of declared.openuiComponents) {
      if (existingNames.has(comp.name) || seenInPlugin.has(comp.name)) {
        throw new AppError(
          "CONFLICT",
          `OpenUI component "${comp.name}" declared by "${manifest.name}" collides with an existing component`,
        );
      }
      seenInPlugin.add(comp.name);
    }
    try {
      for (const descriptor of declared.connectors) {
        options.connectors?.register(descriptor, { ownerId: manifest.name });
      }
      for (const def of declared.operations) {
        options.operations.register(def, { ownerId: manifest.name });
      }
      options.resources?.registry.register(
        manifest.name,
        declared.resources,
        (id) => Boolean(options.uiActions?.has(id)),
        declared.providers,
      );
      for (const def of declared.uiActions) {
        if (options.resources?.registry.hasPrivateOperation(def.actionType))
          throw new AppError("CONFLICT", "Resource action must be private");
        options.uiActions?.register(def, { ownerId: manifest.name });
      }
    } catch (err) {
      cleanupOwned(manifest.name, declared.disposers);
      throw err;
    }

    const record: ActivatedPluginRecord = {
      name: manifest.name,
      version: manifest.version,
      title: manifest.title,
      discovery: manifest.discovery,
      description: manifest.description,
      operationCount: declared.operations.length,
      connectorCount: declared.connectors.length,
      uiActionCount: declared.uiActions.length,
      runTargets: declared.runTargets,
      activatedAt: nowIso(),
    };
    active.set(manifest.name, {
      record,
      manifest,
      activation: declared.activation,
      openuiComponents: declared.openuiComponents,
      disposers: declared.disposers,
    });
    options.audit?.record({
      actorId: "system",
      action: "plugin.activate",
      targetUri: `coco:plugin:${manifest.name}`,
      outcome: "ok",
      detail: {
        version: manifest.version,
        operations: declared.operations.length,
        connectors: declared.connectors.length,
        uiActions: declared.uiActions.length,
      },
    });
    return record;
  };

  const deactivateLive = (pluginName: string): boolean => {
    const entry = active.get(pluginName);
    if (!entry) return false;
    cleanupOwned(pluginName, entry.disposers);
    active.delete(pluginName);
    options.audit?.record({
      actorId: "system",
      action: "plugin.deactivate",
      targetUri: `coco:plugin:${pluginName}`,
      outcome: "ok",
    });
    return true;
  };

  return {
    loadManifestFromDir: (pluginDir, loadOpts) => {
      const manifestPath = join(pluginDir, "plugin.json");
      let raw: unknown;
      try {
        if (lstatSync(pluginDir).isSymbolicLink()) throw new Error("Invalid plugin root");
        if (!lstatSync(manifestPath).isFile())
          throw new Error("Expected a regular plugin.json file");
        raw = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch (err) {
        throw new AppError(
          "BAD_REQUEST",
          `Failed to read plugin manifest at ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const parsed = parsePluginManifest(raw);
      if (!loadOpts?.allowReserved && isReservedPluginName(parsed.name)) {
        throw new AppError("BAD_REQUEST", `Plugin name "${parsed.name}" uses a reserved prefix`);
      }
      return parsed;
    },

    activate: (manifestInput, facet, actOpts) => {
      if (active.has(manifestInput.name)) {
        throw new AppError("CONFLICT", `Plugin "${manifestInput.name}" is already active`);
      }
      const { manifest, declared } = validateAndCollect(manifestInput, facet, actOpts);
      loaded.set(manifest.name, { manifest, facet, allowReserved: actOpts?.allowReserved });
      return activateDeclared(manifest, declared);
    },

    registerLoaded: (manifestInput, facet, regOpts) => {
      const shouldEnable = regOpts?.enabled !== false;
      const { manifest, declared } = validateAndCollect(manifestInput, facet, {
        allowReserved: regOpts?.allowReserved,
        checksum: regOpts?.checksum,
      });
      const previous = loaded.get(manifest.name);
      const wasActive = deactivateLive(manifest.name);
      try {
        const activated = shouldEnable ? activateDeclared(manifest, declared) : null;
        loaded.set(manifest.name, {
          manifest,
          facet,
          allowReserved: regOpts?.allowReserved,
          checksum: regOpts?.checksum,
        });
        return { loaded: true, activated };
      } catch (error) {
        if (wasActive && previous) {
          const restore = validateAndCollect(previous.manifest, previous.facet, {
            allowReserved: previous.allowReserved,
            checksum: previous.checksum,
          });
          activateDeclared(restore.manifest, restore.declared);
        }
        throw error;
      }
    },

    setEnabled: (pluginName, enabled) => {
      if (!enabled) {
        if (active.has(pluginName)) {
          deactivateLive(pluginName);
          return true;
        }
        return loaded.has(pluginName);
      }
      if (active.has(pluginName)) return true;
      const cached = loaded.get(pluginName);
      if (!cached) return false;
      const { manifest, declared } = validateAndCollect(cached.manifest, cached.facet, {
        allowReserved: cached.allowReserved,
        checksum: cached.checksum,
      });
      activateDeclared(manifest, declared);
      return true;
    },

    unload: (pluginName) => {
      const wasActive = deactivateLive(pluginName);
      const wasLoaded = loaded.delete(pluginName);
      return wasActive || wasLoaded;
    },

    deactivate: (pluginName) => {
      const wasActive = deactivateLive(pluginName);
      loaded.delete(pluginName);
      return wasActive;
    },

    isLoaded: (pluginName) => loaded.has(pluginName) || active.has(pluginName),
    getManifest: (pluginName) =>
      loaded.get(pluginName)?.manifest ?? active.get(pluginName)?.manifest,
    installCliDependency: async (pluginName, dependencyId, installOpts) => {
      if (!cliInstaller) {
        return { ok: false, code: "UNSUPPORTED", message: "当前运行环境不支持托管安装 CLI 工具。" };
      }
      const activeEntry = active.get(pluginName);
      if (!activeEntry) {
        return {
          ok: false,
          code: "PLUGIN_INACTIVE",
          message: `插件「${pluginName}」未处于运行状态。`,
        };
      }
      const dep = activeEntry.manifest.cliDependencies?.find((item) => item.id === dependencyId);
      if (!dep) {
        return {
          ok: false,
          code: "DEPENDENCY_NOT_DECLARED",
          message: `插件「${pluginName}」未声明 CLI 依赖「${dependencyId}」。`,
        };
      }
      return cliInstaller.install({
        pluginName,
        dep,
        actorId: installOpts?.actorId,
        signal: installOpts?.signal,
      });
    },
    cleanupCliTools: (pluginName) => {
      if (!options.pluginStateRootDir) return;
      cleanupPluginCliTools(options.pluginStateRootDir, pluginName);
    },
    listActivated: () => [...active.values()].map((entry) => entry.record),
    listOpenUIComponents: () =>
      [...active.values()]
        .flatMap((entry) => entry.openuiComponents)
        .sort((a, b) => a.name.localeCompare(b.name)),
    ownsOperation: (pluginName, operationId) =>
      active.has(pluginName) && options.operations.ownerOf(operationId) === pluginName,
  };
}
