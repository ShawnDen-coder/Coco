import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Principal } from "../domain/auth.js";
import type { OperationRegistry } from "../domain/operations.js";
import type { PluginHost } from "../domain/plugin-loader.js";

const READ_ONLY_RISK_LEVELS = new Set<string>(["read", "R0"]);

const AGENT_READ_PRINCIPAL: Principal = {
  kind: "user",
  actorId: "coco-agent",
  displayName: "Coco Agent",
  roles: ["viewer"],
  scopes: ["*"],
  authMode: "local",
};

/**
 * Converts a dotted plugin operation ID (e.g. `studio.shotgrid.entities`)
 * into a safe Pi / LLM tool name (`studio_shotgrid_entities`).
 */
export function sanitizePluginToolName(operationId: string): string {
  const cleaned = operationId
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 64) || "plugin_operation";
}

function isReadOnlyOperation(declaredRiskLevel: string, hasWrites: boolean): boolean {
  return !hasWrites && READ_ONLY_RISK_LEVELS.has(declaredRiskLevel);
}

/**
 * Exposes read-only operations owned by activated plugins as native Pi custom tools.
 *
 * Security boundary:
 * - Write operations (`hasWrites: true`) and higher-risk ops (`R1`/`R2`, credential
 *   mutations) are never auto-exposed to the LLM; they stay behind explicit UI actions
 *   and confirmation cards.
 * - Tool execution runs in-process via `OperationRegistry`, so plugin secrets remain
 *   strictly inside plugin memory and never leak into `bash` child processes.
 */
export function buildReadOnlyPluginTools(
  operations?: OperationRegistry,
  pluginHost?: PluginHost,
): ToolDefinition[] {
  if (!operations || !pluginHost) return [];

  const activated = pluginHost.listActivated();
  if (activated.length === 0) return [];

  const usedNames = new Set<string>();
  const tools: ToolDefinition[] = [];

  for (const op of operations.list()) {
    if (!isReadOnlyOperation(String(op.declaredRiskLevel), op.hasWrites)) continue;
    const owner = activated.find((p) => pluginHost.ownsOperation(p.name, op.operationId));
    if (!owner) continue;

    let toolName = sanitizePluginToolName(op.operationId);
    if (usedNames.has(toolName)) {
      let suffix = 2;
      while (usedNames.has(`${toolName}_${suffix}`)) suffix += 1;
      toolName = `${toolName}_${suffix}`.slice(0, 64);
    }
    usedNames.add(toolName);

    const parameters = {
      type: "object",
      additionalProperties: true,
      properties: {},
    } as unknown as ToolDefinition["parameters"];

    tools.push({
      name: toolName,
      label: op.operationId,
      description: `${op.description} (plugin: ${owner.name}, op: ${op.operationId})`,
      promptSnippet: `${op.description} (plugin: ${owner.title})`,
      parameters,
      execute: async (_toolCallId, params, signal) => {
        const result = await operations.execute(
          op.operationId,
          params && typeof params === "object" ? params : {},
          {
            principal: AGENT_READ_PRINCIPAL,
            scope: "agent",
            signal,
          },
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          details: result,
        };
      },
    });
  }

  return tools;
}
