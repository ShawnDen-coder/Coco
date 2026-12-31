import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sanitizePluginToolName } from "@coco/plugin-sdk";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { AppError, toErrorMessage } from "../errors.js";
import { logWarn } from "../logger.js";
import type { AuditLogger } from "./audit.js";
import type { McpToolRisk } from "./mcp-policy.js";
import {
  evaluateRunPolicy,
  type McpConfig,
  McpConfigSchema,
  type McpServerConfig,
  type RunPolicy,
} from "./plugin-manifest.js";

export interface McpToolDescriptor {
  toolName: string;
  originalName: string;
  pluginName: string;
  serverName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  risk: McpToolRisk;
}

export const USER_MCP_OWNER = "user";

export interface McpServerStatus {
  pluginName: string;
  serverName: string;
  source: "plugin" | "user";
  type: McpServerConfig["type"];
  status: "connected" | "error" | "disabled";
  toolCount: number;
  error?: string;
}

interface ConnectedMcpServer {
  pluginName: string;
  serverName: string;
  type: McpServerConfig["type"];
  client: Client;
  transport: Transport;
  tools: McpToolDescriptor[];
}

export function substitutePluginVars(
  value: string,
  pluginRoot: string,
  pluginData: string,
): string {
  return value.replaceAll("${PLUGIN_ROOT}", pluginRoot).replaceAll("${PLUGIN_DATA}", pluginData);
}

export function classifyMcpToolRisk(annotations?: {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}): McpToolRisk {
  if (annotations?.destructiveHint === true) return "destructive";
  if (annotations?.readOnlyHint === true) return "read";
  return "write";
}

export function loadMcpConfigFromDir(pluginDir: string): McpConfig | null {
  const mcpPath = resolve(pluginDir, "mcp.json");
  if (!existsSync(mcpPath)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(mcpPath, "utf8"));
  } catch (err) {
    throw new AppError(
      "BAD_REQUEST",
      `Invalid JSON in mcp.json at "${mcpPath}": ${toErrorMessage(err)}`,
    );
  }
  const parsed = McpConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `Invalid mcp.json: ${parsed.error.message}`);
  }
  return parsed.data;
}

export function buildSafeChildEnv(
  declaredEnv?: Record<string, string>,
  stripEnv?: (env: NodeJS.ProcessEnv) => void,
): Record<string, string> {
  const base: NodeJS.ProcessEnv = { ...process.env };
  stripEnv?.(base);
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(base)) {
    if (typeof val === "string") env[key] = val;
  }
  if (declaredEnv) {
    for (const [key, val] of Object.entries(declaredEnv)) {
      if (key === "PLUGIN_ROOT" || key === "PLUGIN_DATA") continue;
      env[key] = val;
    }
  }
  return env;
}

function resolveServerCwd(cwd: string | undefined, pluginRoot: string, pluginData: string): string {
  if (!cwd) return pluginRoot;
  const resolved = cwd.startsWith("./")
    ? resolve(pluginRoot, cwd)
    : resolve(substitutePluginVars(cwd, pluginRoot, pluginData));
  if (!isInsideRoot(pluginRoot, resolved) && !isInsideRoot(pluginData, resolved)) {
    throw new AppError(
      "BAD_REQUEST",
      `MCP server cwd "${cwd}" escapes plugin root and data directories`,
    );
  }
  return resolved;
}

export interface McpHost {
  activatePlugin(pluginName: string, pluginDir: string): Promise<McpServerStatus[]>;
  deactivatePlugin(pluginName: string): Promise<void>;
  activateUserServer(
    serverName: string,
    cfg: McpServerConfig,
    enabled?: boolean,
  ): Promise<McpServerStatus>;
  deactivateUserServer(serverName: string): Promise<void>;
  reconnectServer(pluginName: string, serverName: string): Promise<McpServerStatus | null>;
  listTools(): McpToolDescriptor[];
  listServerTools(pluginName: string, serverName: string): McpToolDescriptor[];
  findTool(toolName: string): McpToolDescriptor | undefined;
  listStatus(): McpServerStatus[];
  callTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError: boolean }>;
  closeAll(): Promise<void>;
}

export function createMcpHost(options: {
  pluginStateRootDir: string;
  policy?: RunPolicy;
  audit?: AuditLogger;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
}): McpHost {
  const servers = new Map<string, ConnectedMcpServer>();
  const statuses = new Map<string, McpServerStatus>();
  const toolsByName = new Map<string, McpToolDescriptor>();
  const configs = new Map<
    string,
    {
      pluginName: string;
      serverName: string;
      source: "plugin" | "user";
      pluginDir: string;
      pluginData: string;
      cfg: McpServerConfig;
      bypassPolicy: boolean;
    }
  >();

  const serverKey = (pluginName: string, serverName: string) => `${pluginName}/${serverName}`;

  const rebuildToolIndex = () => {
    toolsByName.clear();
    for (const server of servers.values()) {
      for (const tool of server.tools) {
        toolsByName.set(tool.toolName, tool);
      }
    }
  };

  const closeServer = async (key: string) => {
    const existing = servers.get(key);
    if (!existing) return;
    servers.delete(key);
    try {
      await existing.client.close();
    } catch {
      try {
        await existing.transport.close();
      } catch {
        // Best-effort shutdown.
      }
    }
  };

  const connectServer = async (
    pluginName: string,
    serverName: string,
    pluginDir: string,
    pluginData: string,
    cfg: McpServerConfig,
    source: "plugin" | "user" = "plugin",
    bypassPolicy = false,
  ): Promise<McpServerStatus> => {
    const key = serverKey(pluginName, serverName);
    configs.set(key, { pluginName, serverName, source, pluginDir, pluginData, cfg, bypassPolicy });
    await closeServer(key);

    if (!bypassPolicy) {
      if (cfg.type === "stdio") {
        const check = evaluateRunPolicy(
          { kind: "command", executable: cfg.command },
          options.policy,
        );
        if (!check.allowed) {
          const status: McpServerStatus = {
            pluginName,
            serverName,
            source,
            type: cfg.type,
            status: "error",
            toolCount: 0,
            error: check.reason,
          };
          statuses.set(key, status);
          options.audit?.record({
            actorId: "system",
            action: "mcp.server_blocked",
            targetUri: `coco:mcp:${key}`,
            outcome: "denied",
            detail: { command: cfg.command, reason: check.reason },
          });
          return status;
        }
      } else {
        const check = evaluateRunPolicy({ kind: "url", url: cfg.url }, options.policy);
        if (!check.allowed) {
          const status: McpServerStatus = {
            pluginName,
            serverName,
            source,
            type: cfg.type,
            status: "error",
            toolCount: 0,
            error: check.reason,
          };
          statuses.set(key, status);
          options.audit?.record({
            actorId: "system",
            action: "mcp.server_blocked",
            targetUri: `coco:mcp:${key}`,
            outcome: "denied",
            detail: { url: cfg.url, reason: check.reason },
          });
          return status;
        }
      }
    }

    let transport: Transport;
    if (cfg.type === "stdio") {
      const args = (cfg.args ?? []).map((arg) => substitutePluginVars(arg, pluginDir, pluginData));
      const declaredEnv: Record<string, string> = {};
      if (cfg.env) {
        for (const [k, v] of Object.entries(cfg.env)) {
          declaredEnv[k] = substitutePluginVars(v, pluginDir, pluginData);
        }
      }
      const cwd = resolveServerCwd(cfg.cwd, pluginDir, pluginData);
      transport = new StdioClientTransport({
        command: cfg.command,
        args,
        env: buildSafeChildEnv(declaredEnv, options.stripEnv),
        cwd,
      });
    } else if (cfg.type === "streamable-http") {
      transport = new StreamableHTTPClientTransport(new URL(cfg.url), {
        ...(cfg.headers ? { requestInit: { headers: cfg.headers } } : {}),
      });
    } else {
      transport = new SSEClientTransport(new URL(cfg.url), {
        ...(cfg.headers ? { requestInit: { headers: cfg.headers } } : {}),
      });
    }

    const client = new Client({ name: "coco-desktop", version: "1.0.0" }, { capabilities: {} });

    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const tools: McpToolDescriptor[] = (listed.tools ?? []).map((t) => ({
        toolName: sanitizePluginToolName(`mcp_${pluginName}_${serverName}_${t.name}`),
        originalName: t.name,
        pluginName,
        serverName,
        description: t.description ?? `MCP tool ${t.name} from ${pluginName}/${serverName}`,
        inputSchema: (t.inputSchema as Record<string, unknown>) ?? {
          type: "object",
          properties: {},
        },
        risk: classifyMcpToolRisk(t.annotations),
      }));

      servers.set(key, {
        pluginName,
        serverName,
        type: cfg.type,
        client,
        transport,
        tools,
      });
      rebuildToolIndex();

      const status: McpServerStatus = {
        pluginName,
        serverName,
        source,
        type: cfg.type,
        status: "connected",
        toolCount: tools.length,
      };
      statuses.set(key, status);
      options.audit?.record({
        actorId: source === "user" ? "admin" : "system",
        action: "mcp.server_connected",
        targetUri: `coco:mcp:${key}`,
        outcome: "ok",
        detail: { source, type: cfg.type, toolCount: tools.length },
      });
      return status;
    } catch (err) {
      try {
        await client.close();
      } catch {
        // Ignore teardown error.
      }
      const message = toErrorMessage(err);
      logWarn(`mcp server ${key} failed to connect: ${message}`);
      const status: McpServerStatus = {
        pluginName,
        serverName,
        source,
        type: cfg.type,
        status: "error",
        toolCount: 0,
        error: message,
      };
      statuses.set(key, status);
      options.audit?.record({
        actorId: "system",
        action: "mcp.server_error",
        targetUri: `coco:mcp:${key}`,
        outcome: "error",
        detail: { type: cfg.type, error: message },
      });
      return status;
    }
  };

  return {
    activatePlugin: async (pluginName, pluginDir) => {
      const config = loadMcpConfigFromDir(pluginDir);
      if (!config) return [];
      const pluginData = join(options.pluginStateRootDir, pluginName);
      mkdirSync(pluginData, { recursive: true });
      const results: McpServerStatus[] = [];
      for (const [serverName, cfg] of Object.entries(config.mcpServers)) {
        results.push(
          await connectServer(pluginName, serverName, pluginDir, pluginData, cfg, "plugin", false),
        );
      }
      return results;
    },

    deactivatePlugin: async (pluginName) => {
      const keys = [...servers.keys()].filter((k) => k.startsWith(`${pluginName}/`));
      for (const key of keys) {
        await closeServer(key);
        statuses.delete(key);
        configs.delete(key);
      }
      for (const key of [...statuses.keys()]) {
        if (key.startsWith(`${pluginName}/`)) {
          statuses.delete(key);
          configs.delete(key);
        }
      }
      rebuildToolIndex();
    },

    activateUserServer: async (serverName, cfg, enabled = true) => {
      const pluginData = join(options.pluginStateRootDir, USER_MCP_OWNER, serverName);
      mkdirSync(pluginData, { recursive: true });
      const key = serverKey(USER_MCP_OWNER, serverName);
      if (!enabled) {
        await closeServer(key);
        rebuildToolIndex();
        configs.set(key, {
          pluginName: USER_MCP_OWNER,
          serverName,
          source: "user",
          pluginDir: pluginData,
          pluginData,
          cfg,
          bypassPolicy: true,
        });
        const disabledStatus: McpServerStatus = {
          pluginName: USER_MCP_OWNER,
          serverName,
          source: "user",
          type: cfg.type,
          status: "disabled",
          toolCount: 0,
        };
        statuses.set(key, disabledStatus);
        return disabledStatus;
      }
      return connectServer(USER_MCP_OWNER, serverName, pluginData, pluginData, cfg, "user", true);
    },

    deactivateUserServer: async (serverName) => {
      const key = serverKey(USER_MCP_OWNER, serverName);
      await closeServer(key);
      statuses.delete(key);
      configs.delete(key);
      rebuildToolIndex();
    },

    reconnectServer: async (pluginName, serverName) => {
      const key = serverKey(pluginName, serverName);
      const saved = configs.get(key);
      if (!saved) return null;
      return connectServer(
        saved.pluginName,
        saved.serverName,
        saved.pluginDir,
        saved.pluginData,
        saved.cfg,
        saved.source,
        saved.bypassPolicy,
      );
    },

    listTools: () => [...toolsByName.values()],
    listServerTools: (pluginName, serverName) =>
      [...toolsByName.values()].filter(
        (tool) => tool.pluginName === pluginName && tool.serverName === serverName,
      ),
    findTool: (toolName) => toolsByName.get(toolName),
    listStatus: () => [...statuses.values()],

    callTool: async (toolName, args) => {
      const descriptor = toolsByName.get(toolName);
      if (!descriptor) {
        throw new AppError("NOT_FOUND", `MCP tool not found: "${toolName}"`);
      }
      const key = serverKey(descriptor.pluginName, descriptor.serverName);
      const server = servers.get(key);
      if (!server) {
        throw new AppError("CONFLICT", `MCP server "${key}" is not connected`);
      }
      const result = await server.client.callTool({
        name: descriptor.originalName,
        arguments: args,
      });
      const rawContent = Array.isArray(result.content) ? result.content : [];
      const textParts: Array<{ type: "text"; text: string }> = rawContent.map((item) => {
        if (item && typeof item === "object" && "type" in item && item.type === "text") {
          return { type: "text", text: String((item as { text?: unknown }).text ?? "") };
        }
        return { type: "text", text: JSON.stringify(item) };
      });
      if (textParts.length === 0) {
        textParts.push({ type: "text", text: JSON.stringify(result) });
      }
      return { content: textParts, isError: Boolean(result.isError) };
    },

    closeAll: async () => {
      for (const key of [...servers.keys()]) {
        await closeServer(key);
      }
      statuses.clear();
      configs.clear();
      toolsByName.clear();
    },
  };
}
