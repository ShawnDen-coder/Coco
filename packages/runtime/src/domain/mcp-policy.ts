import { z } from "zod";
import { nowIso } from "../utils.js";
import type { DomainDb } from "./storage/db.js";

export const MCP_POLICY_STATE_KEY = "mcp.approval_policy";

export const McpApprovalModeSchema = z.enum(["always_ask", "read_only_auto", "allow_all"]);
export type McpApprovalMode = z.infer<typeof McpApprovalModeSchema>;

export const McpApprovalPolicySchema = z
  .object({
    defaultMode: McpApprovalModeSchema.default("always_ask"),
    perPlugin: z.record(z.string().min(1), McpApprovalModeSchema).optional(),
    perServer: z.record(z.string().min(1), McpApprovalModeSchema).optional(),
  })
  .strict();

export type McpApprovalPolicy = z.infer<typeof McpApprovalPolicySchema>;

export const DEFAULT_MCP_APPROVAL_POLICY: McpApprovalPolicy = {
  defaultMode: "always_ask",
};

export type McpToolRisk = "read" | "write" | "destructive";

export function resolveMcpApprovalMode(
  policy: McpApprovalPolicy,
  pluginName?: string,
  serverName?: string,
): McpApprovalMode {
  if (pluginName && serverName !== undefined) {
    const serverKey = `${pluginName}/${serverName}`;
    const perServer = policy.perServer?.[serverKey];
    if (perServer) return perServer;
  }
  if (pluginName) {
    const perPlugin = policy.perPlugin?.[pluginName];
    if (perPlugin && Object.hasOwn(policy.perPlugin ?? {}, pluginName)) return perPlugin;
  }
  return policy.defaultMode;
}

/**
 * Evaluates whether invoking an MCP tool exceeds the user's configured approval mode
 * and must escalate to in-chat confirmation.
 */
export function evaluateMcpToolApproval(
  risk: McpToolRisk,
  mode: McpApprovalMode,
): { needsApproval: boolean; riskLevel: "medium" | "high" } {
  const riskLevel = risk === "destructive" ? "high" : "medium";
  if (mode === "allow_all") {
    return { needsApproval: false, riskLevel };
  }
  if (mode === "read_only_auto") {
    return { needsApproval: risk !== "read", riskLevel };
  }
  return { needsApproval: true, riskLevel };
}

export interface McpPolicyStore {
  get(): McpApprovalPolicy;
  set(next: McpApprovalPolicy): McpApprovalPolicy;
}

export function createMcpPolicyStore(domainDb: DomainDb): McpPolicyStore {
  const read = (): McpApprovalPolicy => {
    const row = domainDb.db
      .prepare("SELECT value FROM server_state WHERE key = ?")
      .get(MCP_POLICY_STATE_KEY) as { value?: string } | undefined;
    if (!row?.value) return { ...DEFAULT_MCP_APPROVAL_POLICY };
    try {
      const parsed = McpApprovalPolicySchema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : { ...DEFAULT_MCP_APPROVAL_POLICY };
    } catch {
      return { ...DEFAULT_MCP_APPROVAL_POLICY };
    }
  };

  return {
    get: read,
    set: (next) => {
      const parsed = McpApprovalPolicySchema.parse(next);
      const serialized = JSON.stringify(parsed);
      const ts = nowIso();
      domainDb.db
        .prepare(
          `INSERT INTO server_state (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(MCP_POLICY_STATE_KEY, serialized, ts);
      return parsed;
    },
  };
}
