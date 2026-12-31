import { randomUUID } from "node:crypto";
import type { ExtensionFactory, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import type { McpHost } from "./domain/mcp-host.js";
import {
  evaluateMcpToolApproval,
  type McpApprovalPolicy,
  resolveMcpApprovalMode,
} from "./domain/mcp-policy.js";
import type { ApprovalRecord } from "./rpc/types.js";

export type ApprovalDecision = "approve" | "deny" | "timeout";

interface PendingApproval {
  record: ApprovalRecord;
  timer: NodeJS.Timeout;
  resolve: (decision: ApprovalDecision) => void;
}

const HIGH_RISK_SHELL_PATTERNS: RegExp[] = [
  /\brm\b(?=[\s\S]*(?:-r\b|-[a-z]*r[a-z]*\b|--recursive\b))(?=[\s\S]*(?:-f\b|-[a-z]*f[a-z]*\b|--force\b))/i,
  /\bRemove-Item\b(?=[\s\S]*-Recurse\b)(?=[\s\S]*-Force\b)/i,
  /\b(?:del|erase)\b[^\r\n]*\/s\b[^\r\n]*\/q\b|\b(?:rmdir|rd)\b[^\r\n]*\/s\b[^\r\n]*\/q\b/i,
  /\bgit\s+push\b.*(--force|-f\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\b(mkfs|dd\s+if=|shutdown|reboot)\b/i,
  /\bchmod\s+(-R\s+)?(0?777|a\+rwx)\b/i,
  /\bcurl\b.*(-X\s*(POST|PUT|DELETE|PATCH)|--data(?:-binary|-raw)?|-d\s|-F\s|--form\b|-T\s|--upload-file\b)/i,
  /\b(?:curl|wget)\b[^|\r\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i,
  /\b(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^\r\n]*-Method\s+(?:Post|Put|Delete|Patch)\b/i,
  /\b(?:powershell|pwsh)(?:\.exe)?\b[^\r\n]*-(?:EncodedCommand|enc)\b/i,
  /\bwget\b.*(--post-|--body-data|--body-file)/i,
];

const SENSITIVE_ENV_PATH_RE = /(?:^|[\\/])\.env(?:\.(?!example$|schema$)[^\\/\s]+)?$/i;
const SENSITIVE_ENV_COMMAND_RE =
  /(?:^|[\s'"=/\\])\.env(?:\.(?!example\b|schema\b)[a-z0-9_.-]+)?(?=$|[\s'"`;|&)])/i;
// Cover the new sibling agent/ directory with the same approval as the old .pi path.
const AGENT_CONFIG_RE = /(?:^|[\\/\s'"])(?:\.pi|\.coco|agent)(?=[\\/\s'"]|$)/i;
const ENV_DUMP_COMMAND_RE = /\bprintenv\b|Get-ChildItem\s+Env:|^\s*env\s*(?:\||$)/i;
const SENSITIVE_SECRET_PATH_RE = /(?:^|[\\/])secrets([\\/]|$)|(?:^|[\\/])auth\.json$/i;

const SAFE_BUILTIN_TOOLS = new Set(["find", "ls"]);

function classifyToolCall(
  event: ToolCallEvent,
  trustedReadTools?: ReadonlySet<string>,
  mcpHost?: McpHost,
  getMcpPolicy?: () => McpApprovalPolicy,
): { riskLevel: "medium" | "high"; preview: string } | null {
  if (SAFE_BUILTIN_TOOLS.has(event.toolName) || trustedReadTools?.has(event.toolName)) {
    return null;
  }

  const mcpTool = mcpHost?.findTool(event.toolName);
  if (mcpTool) {
    const policy = getMcpPolicy?.() ?? { defaultMode: "always_ask" as const };
    const mode = resolveMcpApprovalMode(policy, mcpTool.pluginName, mcpTool.serverName);
    const verdict = evaluateMcpToolApproval(mcpTool.risk, mode);
    if (!verdict.needsApproval) return null;
    let argPreview = "";
    try {
      argPreview = JSON.stringify(event.input ?? {}).slice(0, 500);
    } catch {
      argPreview = "[unserializable input]";
    }
    return {
      riskLevel: verdict.riskLevel,
      preview: `[MCP ${mcpTool.pluginName}/${mcpTool.serverName}] ${mcpTool.originalName} ${argPreview}`,
    };
  }

  if (event.toolName === "grep") {
    const filePath = String(event.input.path ?? "");
    const glob = String(event.input.glob ?? "");
    if (
      SENSITIVE_SECRET_PATH_RE.test(filePath) ||
      SENSITIVE_ENV_PATH_RE.test(filePath) ||
      SENSITIVE_SECRET_PATH_RE.test(glob) ||
      SENSITIVE_ENV_COMMAND_RE.test(glob)
    ) {
      return { riskLevel: "high", preview: `grep ${filePath || glob}`.trim() };
    }
    return null;
  }

  if (event.toolName === "bash" || event.toolName === "powershell") {
    const command = String(event.input.command ?? "");
    if (HIGH_RISK_SHELL_PATTERNS.some((re) => re.test(command))) {
      return { riskLevel: "high", preview: command.slice(0, 600) };
    }
    if (SENSITIVE_SECRET_PATH_RE.test(command) || SENSITIVE_ENV_COMMAND_RE.test(command)) {
      return { riskLevel: "high", preview: command.slice(0, 600) };
    }
    if (AGENT_CONFIG_RE.test(command) || ENV_DUMP_COMMAND_RE.test(command)) {
      return { riskLevel: "medium", preview: command.slice(0, 600) };
    }
    return null;
  }

  if (event.toolName === "read") {
    const filePath = String(event.input.path ?? "");
    if (SENSITIVE_SECRET_PATH_RE.test(filePath) || SENSITIVE_ENV_PATH_RE.test(filePath)) {
      return { riskLevel: "high", preview: `read ${filePath}` };
    }
    return null;
  }

  if (event.toolName === "write" || event.toolName === "edit") {
    const filePath = String(event.input.path ?? "");
    if (SENSITIVE_SECRET_PATH_RE.test(filePath)) {
      return { riskLevel: "high", preview: `${event.toolName} ${filePath}` };
    }
    if (AGENT_CONFIG_RE.test(filePath) || SENSITIVE_ENV_PATH_RE.test(filePath)) {
      return { riskLevel: "medium", preview: `${event.toolName} ${filePath}` };
    }
    return null;
  }

  // Fail closed: unknown custom tools require approval unless explicitly declared read-only.
  let argPreview = "";
  try {
    argPreview = JSON.stringify(event.input ?? {}).slice(0, 500);
  } catch {
    argPreview = "[unserializable input]";
  }
  return { riskLevel: "medium", preview: `${event.toolName} ${argPreview}` };
}

export interface ApprovalController {
  extension: ExtensionFactory;
  getPending(): ApprovalRecord[];
  resolve(approvalId: string, decision: "approve" | "deny"): boolean;
  denyAll(reason: ApprovalDecision): void;
}

export function createApprovalController(options: {
  timeoutMs: number;
  getActiveTurnId: () => string;
  trustedReadTools?: ReadonlySet<string>;
  mcpHost?: McpHost;
  getMcpPolicy?: () => McpApprovalPolicy;
  onRequired: (record: ApprovalRecord) => void;
  onResolved: (approvalId: string, decision: ApprovalDecision) => void;
}): ApprovalController {
  const pending = new Map<string, PendingApproval>();

  const settle = (approvalId: string, decision: ApprovalDecision): boolean => {
    const entry = pending.get(approvalId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(approvalId);
    entry.resolve(decision);
    options.onResolved(approvalId, decision);
    return true;
  };

  const requestApproval = (
    toolCallId: string,
    toolName: string,
    riskLevel: "medium" | "high",
    preview: string,
  ): Promise<ApprovalDecision> => {
    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + options.timeoutMs).toISOString();
    const record: ApprovalRecord = {
      approvalId,
      turnId: options.getActiveTurnId(),
      toolCallId,
      toolName,
      riskLevel,
      preview,
      expiresAt,
    };

    return new Promise<ApprovalDecision>((resolve) => {
      const timer = setTimeout(() => {
        settle(approvalId, "timeout");
      }, options.timeoutMs);
      timer.unref?.();

      pending.set(approvalId, { record, timer, resolve });
      options.onRequired(record);
    });
  };

  const extension: ExtensionFactory = (pi) => {
    pi.on("tool_call", async (event) => {
      const risk = classifyToolCall(
        event,
        options.trustedReadTools,
        options.mcpHost,
        options.getMcpPolicy,
      );
      if (!risk) return undefined;

      const decision = await requestApproval(
        event.toolCallId,
        event.toolName,
        risk.riskLevel,
        risk.preview,
      );

      if (decision === "approve") return undefined;
      return {
        block: true,
        reason:
          decision === "timeout"
            ? "Approval timed out and the action was blocked automatically."
            : "User denied this tool execution.",
      };
    });
  };

  return {
    extension,
    getPending: () => [...pending.values()].map((item) => item.record),
    resolve: (approvalId, decision) => settle(approvalId, decision),
    denyAll: (reason) => {
      for (const id of [...pending.keys()]) {
        settle(id, reason);
      }
    },
  };
}
