import { sanitizePluginToolName } from "@coco/plugin-sdk";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import type { PersistentApprovalStore, StandingGrantStore } from "../domain/approvals.js";
import type { AuditLogger } from "../domain/audit.js";
import type { Principal } from "../domain/auth.js";
import type { ChangeSetEngine } from "../domain/changesets.js";
import type { DataSnapshotStore } from "../domain/data-snapshots.js";
import { operationPolicy } from "../domain/operation-policy.js";
import { invokeGuardedOperation } from "../domain/operation-tools.js";
import {
  OperationInputError,
  type OperationMetadata,
  type OperationRegistry,
} from "../domain/operations.js";
import type { HeadlessUiBridge } from "../domain/pi-ui-bridge.js";
import type { PluginHost } from "../domain/plugin-loader.js";
import type { ResourceCatalog } from "../domain/resource-catalog.js";
import {
  type StepOutcome,
  type ToolUiColumn,
  type ToolUiHint,
  ToolUiHintSchema,
} from "../types/primitives.js";
import { CAPABILITY_SEARCH, capabilityCatalog } from "./capabilities.js";

export { sanitizePluginToolName };

function withInputHelp(tool: ToolDefinition): ToolDefinition {
  return {
    ...tool,
    async execute(...args) {
      try {
        return await tool.execute(...args);
      } catch (error) {
        if (!(error instanceof OperationInputError)) throw error;
        const failure = {
          ok: false,
          outcome: "rejected",
          code: "INVALID_INPUT",
          operationId: error.operationId,
          error: "Invalid operation parameters",
          recoveryHint:
            "Check cli_inspect for this operationId and correct the input. Do not retry unchanged.",
        };
        return { content: [{ type: "text", text: JSON.stringify(failure) }], details: failure };
      }
    },
  };
}

function unavailableOperation(operationId: string) {
  const failure = {
    ok: false,
    outcome: "failed",
    code: "OPERATION_UNAVAILABLE",
    error: `Operation not enabled or not found: ${operationId}`,
    recoveryHint: "Refresh available operations with cli_catalog. Do not bypass disabled plugins.",
  };
  return { content: [{ type: "text" as const, text: JSON.stringify(failure) }], details: failure };
}

const DEFAULT_MAX_DIRECT_READ_TOOLS = 8;
const COMPACT_PREVIEW_ROWS = 5;
const STATUS_FIELD_SUFFIX_RE = /_status(_list)?$/i;

// Kept as `kind: "user"` solely for plugin Principal contract compatibility while
// strictly restricted to least-privilege viewer role and `plugin:read` scope.
export function createAgentReadPrincipal(): Extract<Principal, { kind: "user" }> {
  return {
    kind: "user",
    actorId: "coco-agent",
    displayName: "Coco Agent",
    roles: ["viewer"],
    scopes: ["plugin:read"],
    authMode: "local",
  };
}

// Pi accepts JSON Schema at runtime but types the parameter as a TypeBox schema.
function toolParameters(schema: Record<string, unknown>): ToolDefinition["parameters"] {
  return schema as unknown as ToolDefinition["parameters"];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

// A local snapshot may contain only one page from its upstream source.
const SourcePageSchema = z
  .object({
    count: z.number().int().nonnegative(),
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    hasMore: z.boolean().nullable().optional(),
    nextOffset: z.number().int().nonnegative().nullable().optional(),
  })
  .strict();

function extractSnapshotTarget(data: unknown): {
  snapshotData: unknown;
  rows: Array<Record<string, unknown>> | null;
} {
  if (Array.isArray(data) && data.every(isPlainRecord)) {
    return { snapshotData: data, rows: data };
  }
  if (isPlainRecord(data)) {
    for (const key of ["records", "items", "entities", "rows"]) {
      const candidate = data[key];
      if (Array.isArray(candidate) && candidate.every(isPlainRecord)) {
        return { snapshotData: candidate, rows: candidate };
      }
    }
  }
  return { snapshotData: data, rows: null };
}

function inferColumns(rows: Array<Record<string, unknown>>): ToolUiColumn[] {
  const seen: string[] = [];
  for (const row of rows.slice(0, 5)) {
    for (const key of Object.keys(row)) {
      if (!seen.includes(key)) seen.push(key);
      if (seen.length >= 6) break;
    }
    if (seen.length >= 6) break;
  }
  return seen.map((key) => ({ key, label: key }));
}

function extractRecoveryCommand(
  details: Record<string, unknown> | undefined,
): string[] | undefined {
  const recovery = details?.recovery;
  if (isPlainRecord(recovery) && Array.isArray(recovery.command)) {
    const cmd = recovery.command.filter((v): v is string => typeof v === "string");
    if (cmd.length > 0) return cmd;
  }
  if (Array.isArray(details?.recoveryCommand)) {
    const cmd = details.recoveryCommand.filter((v): v is string => typeof v === "string");
    if (cmd.length > 0) return cmd;
  }
  return undefined;
}

function normalizeStepOutcome(raw: unknown): StepOutcome | undefined {
  if (raw === "confirmed" || raw === "applied") return "confirmed";
  if (raw === "rejected" || raw === "failed") return "rejected";
  if (raw === "unknown") return "unknown";
  return undefined;
}

/**
 * Infers a deterministic GenUI hint from a structured CLI/plugin operation result.
 * Explicit `details.uiHint` emitted by the plugin always takes precedence.
 */
export function inferToolUiHint(input: {
  operationId: string;
  system: string;
  title?: string;
  result: {
    outcome?: string;
    data?: unknown;
    details?: Record<string, unknown>;
    errorMessage?: string;
  };
  retryReadParams?: Record<string, unknown>;
}): ToolUiHint | undefined {
  const details = input.result.details;
  const rawHint = details?.uiHint;
  if (rawHint && typeof rawHint === "object") {
    const parsed = ToolUiHintSchema.safeParse(rawHint);
    if (parsed.success) {
      return {
        ...parsed.data,
        operationId: parsed.data.operationId ?? input.operationId,
        system: parsed.data.system ?? input.system,
        ...(input.retryReadParams && !parsed.data.retryReadParams
          ? { retryReadParams: input.retryReadParams }
          : {}),
      };
    }
  }

  const recoveryCommand = extractRecoveryCommand(details);
  if (input.result.outcome === "unknown") {
    return {
      view: "recovery",
      pinned: true,
      title: input.title ?? input.operationId,
      system: input.system,
      operationId: input.operationId,
      ...(recoveryCommand ? { recoveryCommand } : {}),
    };
  }

  if (details?.code === "AUTH_REQUIRED") {
    return {
      view: "auth",
      pinned: true,
      title: input.title ?? `${input.system} 需要登录`,
      system: input.system,
      operationId: input.operationId,
    };
  }

  if (
    Array.isArray(details?.diffs) ||
    Array.isArray((input.result.data as Record<string, unknown> | undefined)?.changes)
  ) {
    return {
      view: "diff",
      pinned: true,
      title: input.title ?? input.operationId,
      system: input.system,
      operationId: input.operationId,
    };
  }

  const { rows } = extractSnapshotTarget(input.result.data);
  if (rows && rows.length > 0) {
    const sample = rows[0] ?? {};
    const columns = inferColumns(rows);
    const statusField =
      ["status", "state"].find((k) => k in sample) ??
      Object.keys(sample).find((k) => STATUS_FIELD_SUFFIX_RE.test(k));
    return {
      view: "table",
      pinned: true,
      title: input.title ?? input.operationId,
      system: input.system,
      operationId: input.operationId,
      columns,
      ...(statusField ? { statusField } : {}),
      ...(input.retryReadParams ? { retryReadParams: input.retryReadParams } : {}),
    };
  }

  if (isPlainRecord(input.result.data)) {
    const d = input.result.data;
    if (
      (typeof d.type === "string" && (typeof d.id === "number" || typeof d.id === "string")) ||
      input.operationId.endsWith(".get")
    ) {
      return {
        view: "record",
        pinned: true,
        title:
          typeof d.type === "string" && d.id !== undefined
            ? `${d.type}/${String(d.id)}`
            : (input.title ?? input.operationId),
        system: input.system,
        operationId: input.operationId,
        ...(input.retryReadParams ? { retryReadParams: input.retryReadParams } : {}),
      };
    }
  }

  return undefined;
}

export interface PluginToolRuntimeOptions {
  resources?: Pick<ResourceCatalog, "has" | "executeList">;
  dataSnapshots?: DataSnapshotStore;
  audit?: AuditLogger;
  approvals?: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  uiBridge?: HeadlessUiBridge;
  sessionId?: string;
  operationScores?: ReadonlyMap<string, number>;
  maxDirectReadTools?: number;
  reservedToolNames?: ReadonlySet<string>;
}

function listOwnerOpenUIWidgets(pluginHost: PluginHost | undefined, ownerId: string): string[] {
  if (!pluginHost?.listOpenUIComponents) return [];
  return pluginHost
    .listOpenUIComponents()
    .filter((comp) => comp.ownerId === ownerId)
    .map((comp) => comp.name);
}

type AttachResource = Awaited<ReturnType<ResourceCatalog["executeList"]>>["attach"];

async function executeRead(
  operations: OperationRegistry,
  resources: Pick<ResourceCatalog, "has" | "executeList"> | undefined,
  id: string,
  params: Record<string, unknown>,
  ctx: Parameters<OperationRegistry["execute"]>[2],
) {
  if (resources?.has(id)) return resources.executeList(id, params, ctx);
  return { result: await operations.execute(id, params, ctx), attach: undefined };
}

function buildSnapshotWrappedToolResult(input: {
  attach?: AttachResource;
  op: OperationMetadata;
  params: Record<string, unknown>;
  result: {
    outcome?: string;
    data?: unknown;
    details?: Record<string, unknown>;
    recoveryHint?: string;
    errorMessage?: string;
  };
  dataSnapshots: DataSnapshotStore;
  sessionId?: string;
  toolCallId?: string;
  audit?: AuditLogger;
  principal: Principal;
  availableWidgets?: string[];
}) {
  const {
    op,
    params,
    result,
    dataSnapshots,
    sessionId,
    toolCallId,
    audit,
    principal,
    availableWidgets = [],
  } = input;
  const uiHint = inferToolUiHint({
    operationId: op.operationId,
    system: op.system,
    result,
    ...(op.hasWrites ? {} : { retryReadParams: params }),
  });
  const outcome = normalizeStepOutcome(result.outcome);
  let dataRef: string | undefined;
  let hasMore = false;
  let preview: unknown;
  let rowCount: number | null = null;

  if (result.data !== undefined) {
    const { snapshotData } = extractSnapshotTarget(result.data);
    try {
      const snap = dataSnapshots.put({
        sessionId,
        toolCallId,
        data: snapshotData,
      });
      input.attach?.(snap, snapshotData);
      dataRef = snap.dataRef;
      hasMore = snap.hasMore;
      preview = snap.preview;
      rowCount = snap.rowCount;
    } catch {
      // Fall back to bounded preview if snapshot persistence rejects oversized data.
      preview = Array.isArray(snapshotData)
        ? snapshotData.slice(0, COMPACT_PREVIEW_ROWS)
        : snapshotData;
    }
  }

  const ok =
    result.outcome !== "failed" && result.outcome !== "rejected" && result.outcome !== "unknown";
  const widgetHintSuffix =
    ok && availableWidgets.length > 0
      ? `（请从以下插件 OpenUI 部件中按需挑选展示：${availableWidgets.join(", ")}）`
      : "";
  const summary = ok
    ? rowCount !== null
      ? `${op.operationId} 返回 ${rowCount} 条记录${hasMore ? "（已落盘快照，支持分页）" : ""}${widgetHintSuffix}`
      : `${op.operationId} 执行完成${widgetHintSuffix}`
    : (result.errorMessage ?? `${op.operationId} 执行失败`);

  const sourcePage = SourcePageSchema.safeParse(
    isPlainRecord(result.data) ? result.data.pagination : undefined,
  );
  const llmReceipt = {
    ok,
    summary,
    ...(outcome ? { outcome } : {}),
    ...(dataRef ? { dataRef, hasMore } : {}),
    ...(uiHint ? { uiHint } : {}),
    ...(ok && availableWidgets.length > 0 ? { availableWidgets } : {}),
    ...(preview !== undefined ? { preview } : {}),
    ...(result.recoveryHint ? { recoveryHint: result.recoveryHint } : {}),
    ...(result.errorMessage ? { error: result.errorMessage } : {}),
    meta: {
      system: op.system,
      operationId: op.operationId,
      ...(sourcePage.success ? { sourcePage: sourcePage.data } : {}),
      rowCount,
    },
  };

  const details: Record<string, unknown> = {
    ...(result.details ?? {}),
    ...(outcome ? { outcome } : {}),
    ...(result.recoveryHint ? { recoveryHint: result.recoveryHint } : {}),
    ...(dataRef ? { dataRef, hasMore } : {}),
    ...(uiHint ? { uiHint } : {}),
  };

  try {
    audit?.record({
      actorId: principal.actorId,
      action: "plugin.tool_call",
      targetUri: `coco:${op.system}:op/${op.operationId}`,
      outcome: outcome === "unknown" ? "unknown" : ok ? "ok" : "error",
      sessionId,
      toolCallId,
      cliName: op.system,
      commandPath: op.operationId,
      mode: op.hasWrites ? "execute" : "read",
      dataRef,
      detail: rowCount !== null ? { rowCount } : undefined,
    });
  } catch {
    // Do not mask tool outcome on audit write errors.
  }

  return {
    // Keep structured receipts compact for the bounded transcript and replay preview.
    content: [{ type: "text" as const, text: JSON.stringify(llmReceipt) }],
    details,
  };
}

function formatOperationToolResult(input: {
  ownerId: string | undefined;
  attach?: AttachResource;
  op: OperationMetadata;
  params: Record<string, unknown>;
  result: {
    outcome?: string;
    data?: unknown;
    details?: Record<string, unknown>;
    recoveryHint?: string;
    errorMessage?: string;
  };
  options?: PluginToolRuntimeOptions;
  toolCallId?: string;
  principal: Principal;
  pluginHost?: PluginHost;
}) {
  if (input.options?.dataSnapshots) {
    return buildSnapshotWrappedToolResult({
      op: input.op,
      params: input.params,
      result: input.result,
      dataSnapshots: input.options.dataSnapshots,
      sessionId: input.options.sessionId,
      toolCallId: input.toolCallId,
      audit: input.options.audit,
      principal: input.principal,
      attach: input.attach,
      availableWidgets: input.ownerId
        ? listOwnerOpenUIWidgets(input.pluginHost, input.ownerId)
        : [],
    });
  }
  return {
    content: [{ type: "text" as const, text: JSON.stringify(input.result, null, 2) }],
    details: input.result,
  };
}

/**
 * Exposes read-only operations owned by activated plugins as native Pi custom tools.
 *
 * Security boundary:
 * - Write operations (`hasWrites: true`) and higher-risk ops (`draft_write`/`prod_write`/
 *   `destructive` or legacy `R1`/`R2`) are never auto-exposed as direct tools.
 * - Tool execution checks live plugin ownership on every invocation so hot-disabling
 *   a plugin blocks subsequent calls even inside already-open sessions.
 * - When `dataSnapshots` is provided, structured payloads are persisted to `dataRef` and
 *   compact receipts + `uiHint` are returned so LLMs never re-type large JSON arrays.
 */
export function buildReadOnlyPluginTools(
  operations?: OperationRegistry,
  pluginHost?: PluginHost,
  options?: PluginToolRuntimeOptions,
): ToolDefinition[] {
  if (!operations || !pluginHost) return [];

  const activated = new Map(pluginHost.listActivated().map((plugin) => [plugin.name, plugin]));
  if (activated.size === 0) return [];

  const agentPrincipal = createAgentReadPrincipal();
  const usedNames = new Set<string>();
  const tools: ToolDefinition[] = [];
  const limit = options?.maxDirectReadTools ?? DEFAULT_MAX_DIRECT_READ_TOOLS;

  // Assign collision suffixes before ranking so changing tasks never changes
  // the identity behind a tool name.
  const sortedOps = [...operations.list()].sort((a, b) =>
    a.operationId.localeCompare(b.operationId),
  );
  const assignments = new Map<string, { toolName: string; owner: string }>();
  for (const op of sortedOps) {
    if (!operationPolicy(op.effectiveRiskLevel).isReadOnly) continue;
    const owner = activated.get(operations.ownerOf(op.operationId) ?? "");
    if (!owner || !pluginHost.ownsOperation(owner.name, op.operationId)) continue;
    // Never let a plugin inherit a built-in, MCP or CLI tool's approval policy.
    // A conflicting operation remains accessible by ID through the catalog.
    const base = sanitizePluginToolName(op.operationId);
    if (
      base === CAPABILITY_SEARCH ||
      /^(?:mcp|cli)_/.test(base) ||
      options?.reservedToolNames?.has(base)
    )
      continue;
    let toolName = base;
    for (let n = 2; usedNames.has(toolName); n++) {
      const suffix = `_${n}`;
      toolName = base.slice(0, 64 - suffix.length) + suffix;
    }
    if (options?.reservedToolNames?.has(toolName)) continue;
    usedNames.add(toolName);
    assignments.set(op.operationId, { toolName, owner: owner.name });
  }
  const scores = options?.operationScores;
  if (scores)
    sortedOps.sort((a, b) => (scores.get(b.operationId) ?? 0) - (scores.get(a.operationId) ?? 0));
  for (const op of sortedOps) {
    if (tools.length >= limit) break;
    const assignment = assignments.get(op.operationId);
    if (!assignment) continue;
    const { toolName, owner } = assignment;
    const definition = operations.get(op.operationId);

    const parameters = toolParameters(
      op.parameterSchema ?? {
        type: "object",
        additionalProperties: true,
        properties: {},
      },
    );

    tools.push({
      name: toolName,
      label: op.operationId,
      description: `${op.description} (plugin: ${owner}, op: ${op.operationId})`,
      parameters,
      execute: async (toolCallId, params, signal) => {
        if (
          operations.get(op.operationId) !== definition ||
          !pluginHost.ownsOperation(owner, op.operationId) ||
          !operationPolicy(operations.computeEffectiveRiskLevel(op.operationId)).isReadOnly
        ) {
          const disabledResult = {
            outcome: "failed",
            errorMessage: `Plugin "${owner}" is disabled or changed`,
            recoveryHint: "Refresh available operations with cli_catalog.",
            details: { code: "PLUGIN_DISABLED" },
          };
          return {
            content: [{ type: "text", text: JSON.stringify(disabledResult, null, 2) }],
            details: disabledResult,
          };
        }
        const safeParams =
          params && typeof params === "object" ? (params as Record<string, unknown>) : {};
        const { result, attach } = await executeRead(
          operations,
          options?.resources,
          op.operationId,
          safeParams,
          {
            principal: agentPrincipal,
            scope: "agent",
            signal,
          },
        );
        return formatOperationToolResult({
          op,
          ownerId: owner,
          params: safeParams,
          result,
          attach,
          options,
          toolCallId,
          principal: agentPrincipal,
          pluginHost,
        });
      },
    });
  }

  return tools.map(withInputHelp);
}

/**
 * Progressive discovery meta-tools (`cli_catalog`, `cli_inspect`, `cli_preview`, `cli_call`)
 * that keep tool-schema context constant even when dozens of Agent-friendly CLIs are installed.
 *
 * - Read operations run through `DataSnapshotStore` returning compact receipts + `uiHint`.
 * - Write operations always flow through `invokeGuardedOperation` (preview + approval + CAS).
 */
export function buildCliMetaTools(
  operations?: OperationRegistry,
  pluginHost?: PluginHost,
  options?: PluginToolRuntimeOptions,
): ToolDefinition[] {
  if (!operations || !pluginHost) return [];

  const agentPrincipal = createAgentReadPrincipal();
  const findOwner = (operationId: string) =>
    pluginHost.listActivated().find((p) => pluginHost.ownsOperation(p.name, operationId));

  const listOwnedOps = () => operations.list().filter((op) => Boolean(findOwner(op.operationId)));

  const cliCatalogTool: ToolDefinition = {
    name: "cli_catalog",
    label: "cli_catalog",
    description:
      "Discover enabled plugin operations, including those without a direct tool. Before constructing a URL or shell command, search for a matching domain operation (effect: read for queries).",
    promptSnippet: "Discover enabled CLI/plugin operations",
    parameters: toolParameters({
      type: "object",
      properties: {
        search: { type: "string", description: "Optional keyword match on id/description" },
        system: { type: "string", description: "Optional plugin/system filter" },
        effect: {
          type: "string",
          enum: ["read", "write", "destructive"],
          description: "Optional side-effect filter",
        },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    }),
    execute: async (_toolCallId, rawParams) => {
      const p = isPlainRecord(rawParams) ? rawParams : {};
      const q = typeof p.search === "string" ? p.search.trim().toLowerCase() : "";
      const sys = typeof p.system === "string" ? p.system.trim().toLowerCase() : "";
      const effect = typeof p.effect === "string" ? p.effect : "";
      const limit =
        typeof p.limit === "number" && Number.isInteger(p.limit) && p.limit >= 1
          ? Math.min(p.limit, 50)
          : 25;

      const scores = q
        ? capabilityCatalog({ operations, pluginHost, mcp: [], skills: [] }, q).operationScores
        : undefined;
      const filtered = listOwnedOps()
        .filter((op) => {
          if (sys && !op.system.toLowerCase().includes(sys)) return false;
          const readOnly = operationPolicy(op.effectiveRiskLevel).isReadOnly;
          if (effect === "read" && !readOnly) return false;
          if (effect === "write" && readOnly) return false;
          if (effect === "destructive" && op.effectiveRiskLevel !== "destructive") return false;
          if (
            q &&
            !op.operationId.toLowerCase().includes(q) &&
            !op.description.toLowerCase().includes(q) &&
            !scores?.get(op.operationId)
          ) {
            return false;
          }
          return true;
        })
        .sort((a, b) => (scores?.get(b.operationId) ?? 0) - (scores?.get(a.operationId) ?? 0))
        .slice(0, limit)
        .map((op) => ({
          operationId: op.operationId,
          system: op.system,
          description: op.description,
          riskLevel: op.effectiveRiskLevel,
          hasWrites: op.hasWrites,
        }));

      const payload = { ok: true, count: filtered.length, operations: filtered };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        details: payload,
      };
    },
  };

  const cliInspectTool: ToolDefinition = {
    name: "cli_inspect",
    label: "cli_inspect",
    description: "Fetch the full parameterSchema and risk metadata for one plugin/CLI operation.",
    promptSnippet: "Inspect a single CLI/plugin operation schema",
    parameters: toolParameters({
      type: "object",
      required: ["operationId"],
      properties: {
        operationId: { type: "string" },
      },
      additionalProperties: false,
    }),
    execute: async (_toolCallId, rawParams) => {
      const p = isPlainRecord(rawParams) ? rawParams : {};
      const operationId = typeof p.operationId === "string" ? p.operationId.trim() : "";
      const owner = findOwner(operationId);
      const op = operations.getMetadata(operationId);
      if (!owner || !op) return unavailableOperation(operationId);
      const payload = {
        ok: true,
        operation: {
          ...op,
          plugin: owner.name,
          pluginVersion: owner.version,
          discovery: owner.discovery,
        },
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        details: payload,
      };
    },
  };

  const cliPreviewTool: ToolDefinition = {
    name: "cli_preview",
    label: "cli_preview",
    description:
      "Preview a plugin/CLI operation server-side to obtain authoritative diffs, preimageHash, and risk level before any write.",
    promptSnippet: "Preview CLI/plugin changes with server-computed diff",
    parameters: toolParameters({
      type: "object",
      required: ["operationId"],
      properties: {
        operationId: { type: "string" },
        params: { type: "object", additionalProperties: true },
        scope: { type: "string" },
      },
      additionalProperties: false,
    }),
    execute: async (toolCallId, rawParams, signal) => {
      const p = isPlainRecord(rawParams) ? rawParams : {};
      const operationId = typeof p.operationId === "string" ? p.operationId.trim() : "";
      const inputParams = isPlainRecord(p.params) ? p.params : {};
      const scope = typeof p.scope === "string" && p.scope.trim() ? p.scope.trim() : "agent";
      const owner = findOwner(operationId);
      const op = operations.getMetadata(operationId);
      if (!owner || !op) return unavailableOperation(operationId);
      const preview = await operations.preview(operationId, inputParams, {
        principal: agentPrincipal,
        scope,
        signal,
      });
      let dataRef: string | undefined;
      let hasMore = false;
      let diffPreview: unknown = preview.diffs;
      if (options?.dataSnapshots) {
        try {
          const snap = options.dataSnapshots.put({
            sessionId: options.sessionId,
            toolCallId,
            data: preview.diffs,
          });
          dataRef = snap.dataRef;
          hasMore = snap.hasMore;
          diffPreview = snap.preview;
        } catch {
          diffPreview = preview.diffs.slice(0, COMPACT_PREVIEW_ROWS);
        }
      }
      const uiHint: ToolUiHint = {
        view: "diff",
        pinned: true,
        title: `预演：${operationId}`,
        system: op.system,
        operationId,
        targetUri: preview.targetUris[0],
        preimageHash: preview.preimageHash,
      };
      const payload = {
        ok: true,
        operationId,
        ...preview,
        ...(dataRef ? { dataRef, hasMore } : {}),
        preview: diffPreview,
        uiHint,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        details: { ...payload, data: preview.diffs },
      };
    },
  };

  const cliCallTool: ToolDefinition = {
    name: "cli_call",
    label: "cli_call",
    description:
      "Execute an enabled plugin/CLI operation. Read operations persist large outputs into dataRef with uiHint; write operations are strictly gated by server preview, approval, and CAS checks.",
    promptSnippet: "Call an enabled CLI/plugin operation safely",
    parameters: toolParameters({
      type: "object",
      required: ["operationId"],
      properties: {
        operationId: { type: "string" },
        params: { type: "object", additionalProperties: true },
        scope: { type: "string" },
      },
      additionalProperties: false,
    }),
    execute: async (toolCallId, rawParams, signal) => {
      const p = isPlainRecord(rawParams) ? rawParams : {};
      const operationId = typeof p.operationId === "string" ? p.operationId.trim() : "";
      const inputParams = isPlainRecord(p.params) ? p.params : {};
      const scope = typeof p.scope === "string" && p.scope.trim() ? p.scope.trim() : "agent";
      const owner = findOwner(operationId);
      const op = operations.getMetadata(operationId);
      if (!owner || !op) return unavailableOperation(operationId);

      if (operationPolicy(op.effectiveRiskLevel).isReadOnly) {
        const { result, attach } = await executeRead(
          operations,
          options?.resources,
          operationId,
          inputParams,
          {
            principal: agentPrincipal,
            scope,
            signal,
          },
        );
        return formatOperationToolResult({
          op,
          ownerId: operations.ownerOf(operationId),
          params: inputParams,
          result,
          attach,
          options,
          toolCallId,
          principal: agentPrincipal,
          pluginHost,
        });
      }

      if (!options?.approvals) {
        const blocked = {
          ok: false,
          outcome: "rejected",
          error: `Write operation "${operationId}" blocked: approval store unavailable in this session.`,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(blocked, null, 2) }],
          details: blocked,
        };
      }

      const guarded = await invokeGuardedOperation({
        operations,
        approvals: options.approvals,
        grants: options.grants,
        changesets: options.changesets,
        dataSnapshots: options.dataSnapshots,
        uiBridge: options.uiBridge,
        operationId,
        rawInput: inputParams,
        principal: agentPrincipal,
        scope,
        sessionId: options.sessionId,
        signal,
      });

      const uiHint = inferToolUiHint({
        operationId,
        system: op.system,
        result: {
          outcome: guarded.outcome,
          details: guarded.details,
        },
      });

      const details: Record<string, unknown> = {
        ...(guarded.details ?? {}),
        outcome: guarded.outcome,
        ...(guarded.dataRef ? { dataRef: guarded.dataRef, hasMore: guarded.hasMore } : {}),
        ...(guarded.recoveryHint ? { recoveryHint: guarded.recoveryHint } : {}),
        ...(uiHint ? { uiHint } : {}),
      };
      return {
        content: [{ type: "text", text: JSON.stringify({ ...guarded, uiHint }, null, 2) }],
        details,
      };
    },
  };

  return [
    cliCatalogTool,
    cliInspectTool,
    withInputHelp(cliPreviewTool),
    withInputHelp(cliCallTool),
  ];
}
