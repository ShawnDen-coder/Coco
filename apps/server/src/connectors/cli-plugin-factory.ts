import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { z } from "zod";
import type { ConnectorRegistry } from "../domain/connector-registry.js";
import type { OperationDefinition } from "../domain/operations.js";
import type { ServerPluginFacet } from "../domain/plugin-loader.js";
import type { CanonicalUri, RiskLevel, ToolUiHint } from "../types/primitives.js";
import { type CliConnector, type CliConnectorConfig, createCliConnector } from "./cli-connector.js";

export interface CliCommandSummary {
  name: string;
  description: string;
  effect?: "read" | "write" | "destructive";
  mode?: "discover" | "validate" | "execute";
}

export interface CliCommandDescriptor {
  path: string[];
  description: string;
  effect: "read" | "write" | "destructive";
  requiresAuth?: boolean;
  supportsValidate?: boolean;
  supportsDryRun?: boolean;
  supportsDiff?: boolean;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  uiHint?: Partial<ToolUiHint>;
}

export interface CliPluginManifest {
  /** Plugin name, e.g. `"studio.mytool"`. */
  name: string;
  version: string;
  title: string;
  connector: Omit<CliConnectorConfig, "system">;
  /** Override derived risk level for specific command paths (e.g. `"create": "draft_write"`). */
  riskOverrides?: Readonly<Record<string, RiskLevel>>;
  /** Optional command allowlist filter; when omitted, all execute-mode commands are registered. */
  includeCommands?: readonly string[];
  /** Optional default UI view hint overrides keyed by command path (e.g. `"find": { view: "table" }`). */
  uiHints?: Readonly<Record<string, Partial<ToolUiHint>>>;
}

interface DiscoveryCacheEntry {
  fingerprint: string;
  descriptors: CliCommandDescriptor[];
}

const discoveryCache = new Map<string, DiscoveryCacheEntry>();

function computeBinaryFingerprint(executable: string, version: string): string {
  try {
    const stat = statSync(executable);
    return createHash("sha256")
      .update(`${executable}|${version}|${stat.size}|${stat.mtimeMs}`)
      .digest("hex")
      .slice(0, 16);
  } catch {
    return createHash("sha256").update(`${executable}|${version}`).digest("hex").slice(0, 16);
  }
}

function mapEffectToRisk(
  commandKey: string,
  effect: "read" | "write" | "destructive",
  overrides?: Readonly<Record<string, RiskLevel>>,
): RiskLevel {
  const override = overrides?.[commandKey];
  if (override) return override;
  if (effect === "read") return "read";
  if (effect === "destructive") return "destructive";
  return "prod_write";
}

function extractCliEnvelope<T>(raw: unknown): {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string; recovery?: { command?: string[] } };
} {
  if (raw && typeof raw === "object" && "ok" in raw) {
    return raw as {
      ok: boolean;
      data?: T;
      error?: { code?: string; message?: string; recovery?: { command?: string[] } };
    };
  }
  return { ok: true, data: raw as T };
}

/**
 * Discovers and caches offline command descriptors from an Agent-CLI Contract v1 binary
 * (`commands --json` + `inspect <path> --json`). Cache invalidates automatically when
 * the binary size/mtime or declared plugin version changes.
 */
export async function discoverCliDescriptors(
  connector: CliConnector,
  manifest: Pick<CliPluginManifest, "name" | "version" | "includeCommands"> & {
    executable: string;
  },
  registry: ConnectorRegistry,
  scope = "default",
): Promise<CliCommandDescriptor[]> {
  const fingerprint = computeBinaryFingerprint(manifest.executable, manifest.version);
  const cacheKey = `${manifest.name}:${manifest.executable}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.descriptors;
  }

  const rawCatalog = await registry.runRead(manifest.name, scope, (ctx) => connector.commands(ctx));
  const catalogEnv = extractCliEnvelope<CliCommandSummary[]>(rawCatalog);
  const entries = Array.isArray(catalogEnv.data) ? catalogEnv.data : [];

  const descriptors: CliCommandDescriptor[] = [];
  for (const item of entries) {
    if (!item?.name || item.mode === "discover") continue;
    if (manifest.includeCommands && !manifest.includeCommands.includes(item.name)) continue;
    const parts = item.name.trim().split(/\s+/);
    const rawDesc = await registry.runRead(manifest.name, scope, (ctx) =>
      connector.inspect(ctx, parts),
    );
    const descEnv = extractCliEnvelope<CliCommandDescriptor>(rawDesc);
    if (descEnv.ok && descEnv.data && Array.isArray(descEnv.data.path)) {
      descriptors.push(descEnv.data);
    }
  }

  discoveryCache.set(cacheKey, { fingerprint, descriptors });
  return descriptors;
}

/**
 * Generic declarative factory turning any Agent-CLI Contract v1 binary into a
 * Coco `ServerPluginFacet` without hand-writing per-CLI `server.js` boilerplate.
 * All executions flow through `CliConnector` + `ConnectorRegistry` + `AuditLogger`
 * with bounded `-f -` stdin JSON and automatic `uiHint` / exit-7 recovery metadata.
 */
export function createCliPluginFacet(
  manifest: CliPluginManifest,
  descriptors: readonly CliCommandDescriptor[],
  registry: ConnectorRegistry,
): ServerPluginFacet {
  const connector = createCliConnector({
    ...manifest.connector,
    system: manifest.name,
    cliVersion: manifest.version,
    forceNoInput: manifest.connector.forceNoInput ?? true,
    enforceReadOnlyOnReads: manifest.connector.enforceReadOnlyOnReads ?? true,
  });

  return {
    name: manifest.name,
    version: manifest.version,
    declare(builder) {
      builder.connector(connector.descriptor);
      builder.runsOf({ kind: "command", executable: manifest.connector.executable });

      for (const desc of descriptors) {
        const commandKey = desc.path.join(" ");
        const operationId = `${manifest.name}.${desc.path.join(".")}`;
        const riskLevel = mapEffectToRisk(commandKey, desc.effect, manifest.riskOverrides);
        const hasWrites = riskLevel !== "read";
        const hintOverride = manifest.uiHints?.[commandKey] ?? desc.uiHint;

        const op: OperationDefinition<Record<string, unknown>, unknown> = {
          operationId,
          description: desc.description,
          system: manifest.name,
          declaredRiskLevel: riskLevel,
          hasWrites,
          parameterSchema: desc.inputSchema,
          inputSchema: z.record(z.string(), z.unknown()),
          preview: async (input, ctx) => {
            const targetUri = `coco:${manifest.name}:cmd/${commandKey}` as CanonicalUri;
            if (hasWrites && desc.supportsDiff) {
              const rawPreview = await registry.runRead(manifest.name, ctx.scope, (callCtx) =>
                connector.runReadJson(
                  callCtx,
                  [...desc.path, "-f", "-", "--dry-run", "--diff", "--json"],
                  {
                    stdinJson: input,
                    commandPath: commandKey,
                    mode: "diff",
                    actorId: ctx.principal.actorId,
                  },
                ),
              );
              const env = extractCliEnvelope<{
                changes?: Array<{ field: string; observed?: unknown; proposed?: unknown }>;
              }>(rawPreview);
              const changes = Array.isArray(env.data?.changes) ? env.data.changes : [];
              return {
                targetUris: [targetUri],
                preimageHash: createHash("sha256")
                  .update(JSON.stringify(changes))
                  .digest("hex")
                  .slice(0, 16),
                diffs: changes.map((c) => ({
                  targetUri,
                  field: c.field,
                  before: c.observed ?? null,
                  after: c.proposed ?? null,
                })),
                affectedRows: Math.max(1, changes.length),
              };
            }
            return {
              targetUris: [targetUri],
              preimageHash: createHash("sha256")
                .update(`${commandKey}:${JSON.stringify(input)}`)
                .digest("hex")
                .slice(0, 16),
              diffs: hasWrites
                ? Object.entries(input).map(([field, after]) => ({
                    targetUri,
                    field,
                    before: null,
                    after,
                  }))
                : [],
              affectedRows: hasWrites ? 1 : 0,
            };
          },
          execute: async (input, ctx) => {
            const args = [...desc.path, "-f", "-", "--json"];
            if (hasWrites) args.push("-y");
            try {
              const raw = hasWrites
                ? await registry.runWrite(manifest.name, ctx.scope, (callCtx) =>
                    connector.runWriteJson(callCtx, args, {
                      stdinJson: input,
                      commandPath: commandKey,
                      mode: "execute",
                      actorId: ctx.principal.actorId,
                    }),
                  )
                : await registry.runRead(manifest.name, ctx.scope, (callCtx) =>
                    connector.runReadJson(callCtx, args, {
                      stdinJson: input,
                      commandPath: commandKey,
                      mode: "execute",
                      actorId: ctx.principal.actorId,
                    }),
                  );
              const env = extractCliEnvelope(raw);
              if (!env.ok) {
                return {
                  outcome: "rejected",
                  errorMessage: env.error?.message ?? `CLI command "${commandKey}" failed`,
                  details: {
                    code: env.error?.code,
                    recovery: env.error?.recovery,
                  },
                };
              }
              return {
                outcome: "confirmed",
                data: env.data,
                ...(hintOverride
                  ? {
                      details: {
                        uiHint: {
                          ...hintOverride,
                          pinned: hintOverride.pinned ?? true,
                          system: manifest.name,
                          operationId,
                        },
                      },
                    }
                  : {}),
              };
            } catch (err) {
              const isUnknown =
                err &&
                typeof err === "object" &&
                (err as { kind?: string }).kind === "unknown_outcome";
              if (isUnknown) {
                return {
                  outcome: "unknown",
                  errorMessage: err instanceof Error ? err.message : String(err),
                  recoveryHint: `Outcome unknown for "${commandKey}"; run a read-only verification before retrying.`,
                  details: {
                    uiHint: {
                      view: "recovery",
                      pinned: true,
                      title: commandKey,
                      system: manifest.name,
                      operationId,
                    },
                  },
                };
              }
              return {
                outcome: "rejected",
                errorMessage: err instanceof Error ? err.message : String(err),
              };
            }
          },
        };

        builder.operation(op);
      }
    },
  };
}

export function clearCliDiscoveryCache(): void {
  discoveryCache.clear();
}
