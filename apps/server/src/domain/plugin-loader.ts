import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConnectorDescriptor } from "../connectors/types.js";
import { AppError } from "../errors.js";
import { nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import type { ConnectorRegistry } from "./connector-registry.js";
import type { OperationDefinition, OperationRegistry } from "./operations.js";
import {
  evaluateRunPolicy,
  isReservedPluginName,
  type PluginManifest,
  PluginManifestSchema,
  type RunPolicy,
  type RunTarget,
} from "./plugin-manifest.js";
import type { UiActionHandlerDef, UiActionRegistry } from "./ui-actions.js";

/**
 * Server-side plugin facet following the rule: "A factory only declares; host activates."
 * Plugins never mutate global registries directly.
 */
export interface ServerPluginDeclarationBuilder {
  operation<TInput, TOutput>(def: OperationDefinition<TInput, TOutput>): void;
  connector(descriptor: ConnectorDescriptor): void;
  uiAction<TParams>(def: UiActionHandlerDef<TParams>): void;
  runsOf(target: RunTarget): void;
  onDispose(fn: () => void): void;
}

export interface ServerPluginFacet {
  name: string;
  version: string;
  declare(builder: ServerPluginDeclarationBuilder): void;
}

export interface ActivatedPluginRecord {
  name: string;
  version: string;
  title: string;
  operationCount: number;
  connectorCount: number;
  uiActionCount: number;
  runTargets: RunTarget[];
  activatedAt: string;
}

export interface PluginHostOptions {
  operations: OperationRegistry;
  connectors?: ConnectorRegistry;
  uiActions?: UiActionRegistry;
  policy?: RunPolicy;
  audit?: AuditLogger;
}

export interface PluginHost {
  loadManifestFromDir(pluginDir: string, options?: { allowReserved?: boolean }): PluginManifest;
  activate(
    manifest: PluginManifest,
    facet: ServerPluginFacet,
    options?: { allowReserved?: boolean },
  ): ActivatedPluginRecord;
  deactivate(pluginName: string): boolean;
  listActivated(): ActivatedPluginRecord[];
  ownsOperation(pluginName: string, operationId: string): boolean;
}

export function createPluginHost(options: PluginHostOptions): PluginHost {
  const active = new Map<
    string,
    { record: ActivatedPluginRecord; operationIds: Set<string>; disposers: Array<() => void> }
  >();

  const cleanupOwned = (pluginName: string, disposers: Array<() => void>) => {
    options.uiActions?.unregisterByOwner(pluginName);
    options.operations.unregisterByOwner(pluginName);
    options.connectors?.unregisterByOwner(pluginName);
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Dispose hooks run best-effort during rollback/teardown.
      }
    }
  };

  return {
    loadManifestFromDir: (pluginDir, loadOpts) => {
      const manifestPath = join(pluginDir, "plugin.json");
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch (err) {
        throw new AppError(
          "BAD_REQUEST",
          `Failed to read plugin manifest at ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const parsed = PluginManifestSchema.safeParse(raw);
      if (!parsed.success) {
        throw new AppError("BAD_REQUEST", `Invalid plugin.json: ${parsed.error.message}`);
      }
      if (!loadOpts?.allowReserved && isReservedPluginName(parsed.data.name)) {
        throw new AppError(
          "BAD_REQUEST",
          `Plugin name "${parsed.data.name}" uses a reserved prefix`,
        );
      }
      return parsed.data;
    },

    activate: (manifestInput, facet, actOpts) => {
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
      if (active.has(manifest.name)) {
        throw new AppError("CONFLICT", `Plugin "${manifest.name}" is already active`);
      }

      const operations: OperationDefinition[] = [];
      const connectors: ConnectorDescriptor[] = [];
      const uiActions: UiActionHandlerDef[] = [];
      const runTargets: RunTarget[] = [];
      const disposers: Array<() => void> = [];

      // Collect manifest-declared permissions alongside facet-declared runtime targets.
      for (const url of manifest.permissions?.outboundUrls ?? []) {
        runTargets.push({ kind: "url", url });
      }
      for (const executable of manifest.permissions?.commands ?? []) {
        runTargets.push({ kind: "command", executable });
      }

      facet.declare({
        operation: (def) => operations.push(def as OperationDefinition),
        connector: (descriptor) => connectors.push(descriptor),
        uiAction: (def) => uiActions.push(def as UiActionHandlerDef),
        runsOf: (target) => runTargets.push(target),
        onDispose: (fn) => disposers.push(fn),
      });

      for (const target of runTargets) {
        const check = evaluateRunPolicy(target, options.policy);
        if (!check.allowed) {
          throw new AppError("UNAUTHORIZED", check.reason ?? "Plugin run target denied");
        }
      }

      if (connectors.length > 0 && !options.connectors) {
        throw new AppError("INTERNAL", "ConnectorRegistry is required to activate connectors");
      }
      if (uiActions.length > 0 && !options.uiActions) {
        throw new AppError("INTERNAL", "UiActionRegistry is required to activate UI actions");
      }

      try {
        for (const descriptor of connectors) {
          options.connectors?.register(descriptor, { ownerId: manifest.name });
        }
        for (const def of operations) {
          options.operations.register(def, { ownerId: manifest.name });
        }
        for (const def of uiActions) {
          options.uiActions?.register(def, { ownerId: manifest.name });
        }
      } catch (err) {
        cleanupOwned(manifest.name, disposers);
        throw err;
      }

      const record: ActivatedPluginRecord = {
        name: manifest.name,
        version: manifest.version,
        title: manifest.title,
        operationCount: operations.length,
        connectorCount: connectors.length,
        uiActionCount: uiActions.length,
        runTargets,
        activatedAt: nowIso(),
      };
      active.set(manifest.name, {
        record,
        operationIds: new Set(operations.map((op) => op.operationId)),
        disposers,
      });
      options.audit?.record({
        actorId: "system",
        action: "plugin.activate",
        targetUri: `coco:plugin:${manifest.name}`,
        outcome: "ok",
        detail: {
          version: manifest.version,
          operations: operations.length,
          connectors: connectors.length,
          uiActions: uiActions.length,
        },
      });
      return record;
    },

    deactivate: (pluginName) => {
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
    },

    listActivated: () => [...active.values()].map((entry) => entry.record),
    ownsOperation: (pluginName, operationId) =>
      active.get(pluginName)?.operationIds.has(operationId) ?? false,
  };
}
