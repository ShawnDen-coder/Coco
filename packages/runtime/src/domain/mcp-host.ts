import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { sanitizePluginToolName } from "@coco/plugin-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import { diagnosticErrorCode, diagnosticSubject, logDiagnostic } from "../logger.js";
import type { AuditLogger } from "./audit.js";
import type { McpToolRisk } from "./mcp-policy.js";
import {
  evaluateRunPolicy,
  type McpConfig,
  McpConfigSchema,
  type McpServerConfig,
  PortableMcpServerSchema,
  type RunPolicy,
} from "./plugin-manifest.js";
import {
  componentPath,
  containedPath,
  pluginStatePath,
  resolvePluginCommand,
} from "./plugin-paths.js";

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
  return value.replace(/\$\{PLUGIN_(ROOT|DATA)\}/g, (_, kind) =>
    kind === "ROOT" ? pluginRoot : pluginData,
  );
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
  const mcpPath = componentPath(pluginDir, "mcp.json");
  if (!mcpPath) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(mcpPath, "utf8"));
  } catch (err) {
    throw new AppError(
      "BAD_REQUEST",
      `Invalid JSON in mcp.json at "${mcpPath}": ${toErrorMessage(err)}`,
    );
  }
  const parsed = McpConfigSchema.extend({
    mcpServers: z.record(z.string(), z.unknown()),
  }).safeParse(raw);
  if (!parsed.success)
    throw new AppError("BAD_REQUEST", `Invalid mcp.json: ${parsed.error.message}`);
  const mcpServers: McpConfig["mcpServers"] = Object.create(null);
  for (const [name, value] of Object.entries(parsed.data.mcpServers)) {
    const server = PortableMcpServerSchema.safeParse(value);
    if (server.success) mcpServers[name] = server.data;
    else logDiagnostic("mcp.invalid_config", { subjectRef: diagnosticSubject(name) });
  }
  return { $schema: parsed.data.$schema, mcpServers };
}

export function buildSafeChildEnv(
  declaredEnv?: Record<string, string>,
  stripEnv?: (env: NodeJS.ProcessEnv) => void,
): Record<string, string> {
  const base: NodeJS.ProcessEnv = { ...process.env };
  stripEnv?.(base);
  const env: Record<string, string> = Object.create(null);
  const keys = new Map<string, string>();
  for (const [key, val] of [...Object.entries(base), ...Object.entries(declaredEnv ?? {})]) {
    if (typeof val !== "string") continue;
    const id = process.platform === "win32" ? key.toUpperCase() : key;
    if (id === "PLUGIN_ROOT" || id === "PLUGIN_DATA") continue;
    const prior = keys.get(id);
    if (prior !== undefined) delete env[prior];
    keys.set(id, key);
    env[key] = val;
  }
  return env;
}

export function resolveServerCwd(cwd: string | undefined, pluginRoot: string, pluginData: string) {
  if (!cwd) return pluginRoot;
  const root = /^\$\{PLUGIN_DATA\}/.test(cwd) ? pluginData : pluginRoot;
  const expanded = substitutePluginVars(cwd, pluginRoot, pluginData);
  return containedPath(root, resolve(pluginRoot, expanded), "directory");
}

function transportFor(
  cfg: McpServerConfig,
  pluginDir: string,
  pluginData: string,
  user: boolean,
  stripEnv?: (env: NodeJS.ProcessEnv) => void,
): Transport {
  if (cfg.type === "stdio") {
    const expand = (value: string) => substitutePluginVars(value, pluginDir, pluginData);
    const declared = Object.fromEntries(
      Object.entries(cfg.env ?? {}).map(([k, v]) => [k, expand(v)]),
    );
    return new StdioClientTransport({
      ...resolvePluginCommand(cfg.command, (cfg.args ?? []).map(expand), pluginDir, user),
      cwd: resolveServerCwd(cfg.cwd, pluginDir, pluginData),
      env: {
        ...buildSafeChildEnv(declared, stripEnv),
        PLUGIN_ROOT: pluginDir,
        PLUGIN_DATA: pluginData,
      },
      stderr: "ignore",
    });
  }
  const endpoint = new URL(cfg.url);
  const configured = new Headers(cfg.headers);
  const scopedFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : input);
    if (target.origin !== endpoint.origin) throw new Error("Cross-origin MCP request refused");
    const headers = new Headers(init?.headers);
    for (const [name, value] of configured) {
      if (
        !headers.has(name) &&
        !/^(host|content-length|connection|transfer-encoding|mcp-session-id|mcp-protocol-version)$/i.test(
          name,
        )
      )
        headers.set(name, value);
    }
    return fetch(input, { ...init, headers, redirect: "manual" });
  };
  return cfg.type === "sse"
    ? new SSEClientTransport(endpoint, { fetch: scopedFetch })
    : new StreamableHTTPClientTransport(endpoint, { fetch: scopedFetch });
}

// Distinguish a valid plugin called "user" from manually configured services.
const pluginOwner = (name: string) => (name === USER_MCP_OWNER ? "plugin:user" : name);

const structuredContentSchema = z.record(z.string(), z.json());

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
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    isError: boolean;
    structuredContent?: z.infer<typeof structuredContentSchema>;
  }>;
  closeAll(): Promise<void>;
}

function createToolNameReservation() {
  // Reserve names for the life of the host so a reconnect cannot redirect an
  // already approved call to another tool with the same sanitized spelling.
  const identitiesByName = new Map<string, string>();
  function reserveName(plugin: string, server: string, tool: string) {
    const identity = JSON.stringify([plugin, server, tool]);
    const base = sanitizePluginToolName(`mcp_${plugin}_${server}_${tool}`);
    let name = base;
    let attempt = 0;
    while (identitiesByName.has(name) && identitiesByName.get(name) !== identity) {
      const suffix = createHash("sha256")
        .update(identity)
        .update(String(attempt++))
        .digest("hex")
        .slice(0, 12);
      name = `${base.slice(0, 51)}_${suffix}`;
    }
    identitiesByName.set(name, identity);
    return name;
  }
  return reserveName;
}
export function createMcpHost(options: {
  pluginStateRootDir: string;
  policy?: RunPolicy;
  audit?: AuditLogger;
  stripEnv?: (env: NodeJS.ProcessEnv) => void;
}): McpHost {
  const servers = new Map<string, ConnectedMcpServer>();
  const connecting = new Map<string, Client>();
  const statuses = new Map<string, McpServerStatus>();
  const toolsByName = new Map<string, McpToolDescriptor>();
  const reserveName = createToolNameReservation();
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
    const pending = connecting.get(key);
    connecting.delete(key);
    const existing = servers.get(key);
    if (pending) await pending.close().catch(() => {});
    if (!existing) return;
    servers.delete(key);
    rebuildToolIndex();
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
    const config = { pluginName, serverName, source, pluginDir, pluginData, cfg, bypassPolicy };
    configs.set(key, config);
    statuses.delete(key);
    const superseded: McpServerStatus = {
      pluginName,
      serverName,
      source,
      type: cfg.type,
      status: "disabled",
      toolCount: 0,
    };
    await closeServer(key);
    if (configs.get(key) !== config) return superseded;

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
            detail: { type: cfg.type, reason: "command_not_allowed" },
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
            detail: { type: cfg.type, reason: "url_not_allowed" },
          });
          return status;
        }
      }
    }

    // Invalidate before I/O: a changed tool might now require approval. Never
    // expose a partial page, a superseded revision or a disconnected client.
    let dirty = false;
    let refreshing = false;
    const client = new Client(
      { name: "coco-desktop", version: "1.0.0" },
      {
        capabilities: {},
        listChanged: {
          tools: {
            autoRefresh: false,
            debounceMs: 0,
            onChanged: () => {
              dirty = true;
              const server = servers.get(key);
              if (!server || server.client !== client || configs.get(key) !== config) return;
              server.tools = [];
              rebuildToolIndex();
              statuses.set(key, { ...superseded, status: "connected" });
              if (!refreshing) void refresh(server);
            },
          },
        },
      },
    );
    const loadTools = async (signal: AbortSignal) => {
      // A notification during pagination invalidates every page. Retry within
      // the same deadline, not with a new timeout per notification.
      do {
        dirty = false;
        const tools: McpToolDescriptor[] = [];
        const cursors = new Set<string>();
        const names = new Set<string>();
        let cursor: string | undefined;
        if (client.getServerCapabilities()?.tools)
          do {
            const page = await client.listTools({ cursor }, { timeout: 15000, signal });
            if (dirty || configs.get(key) !== config) break;
            if (cursors.size >= 100 || tools.length + page.tools.length > 2000)
              throw new Error("MCP tool catalog exceeds safety limits");
            for (const t of page.tools) {
              if (names.has(t.name)) throw new Error("Duplicate MCP tool name");
              names.add(t.name);
              tools.push({
                toolName: reserveName(pluginName, serverName, t.name),
                originalName: t.name,
                pluginName,
                serverName,
                description: t.description ?? `MCP tool ${t.name} from ${pluginName}/${serverName}`,
                inputSchema: (t.inputSchema as Record<string, unknown>) ?? {
                  type: "object",
                  properties: {},
                },
                risk: classifyMcpToolRisk(t.annotations),
              });
            }
            cursor = page.nextCursor;
            if (cursor !== undefined) {
              if (cursors.has(cursor)) throw new Error("Repeated MCP tools cursor");
              cursors.add(cursor);
            }
          } while (cursor !== undefined && configs.get(key) === config);

        if (!dirty) return tools;
      } while (configs.get(key) === config && !signal.aborted);
      throw new Error("MCP catalog refresh superseded or timed out");
    };
    async function refresh(server: ConnectedMcpServer) {
      refreshing = true;
      try {
        const tools = await loadTools(AbortSignal.timeout(15000));
        if (servers.get(key) !== server || configs.get(key) !== config) return;
        if (!dirty) {
          server.tools = tools;
          rebuildToolIndex();
          statuses.set(key, { ...superseded, status: "connected", toolCount: tools.length });
        }
      } catch {
        if (servers.get(key) === server && configs.get(key) === config)
          statuses.set(key, {
            ...superseded,
            status: "error",
            error: "MCP tool refresh failed; reconnect the server",
          });
      } finally {
        refreshing = false;
        if (dirty && servers.get(key) === server && configs.get(key) === config)
          void refresh(server);
      }
    }
    let failureEvent: "mcp.connect_failed" | "mcp.discovery_failed" = "mcp.connect_failed";
    try {
      const transport = transportFor(cfg, pluginDir, pluginData, bypassPolicy, options.stripEnv);
      connecting.set(key, client);
      const signal = AbortSignal.timeout(15000);
      await client.connect(transport, { timeout: 15000, signal });
      failureEvent = "mcp.discovery_failed";
      const tools = await loadTools(signal);
      if (configs.get(key) !== config) {
        await client.close();
        return superseded;
      }
      connecting.delete(key);
      const onClose = client.onclose;
      client.onclose = () => {
        onClose?.();
        if (servers.get(key)?.client !== client) return;
        servers.delete(key);
        rebuildToolIndex();
        statuses.set(key, { ...superseded, status: "error", error: "MCP disconnected" });
      };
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
      const connected = servers.get(key);
      if (dirty && connected?.client === client) {
        connected.tools = [];
        rebuildToolIndex();
        void refresh(connected);
      }
      return status;
    } catch (err) {
      try {
        await client.close();
      } catch {
        // Ignore teardown error.
      }
      if (configs.get(key) !== config) return superseded;
      connecting.delete(key);
      const message = toErrorMessage(err);
      const errorCode = diagnosticErrorCode(err);
      logDiagnostic(failureEvent, { subjectRef: diagnosticSubject(key), errorCode });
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
        detail: { type: cfg.type, event: failureEvent, errorCode },
      });
      return status;
    }
  };

  return {
    activatePlugin: async (name, pluginDir) => {
      const config = loadMcpConfigFromDir(pluginDir);
      if (!config) return [];
      const pluginName = pluginOwner(name);
      const pluginData = pluginStatePath(options.pluginStateRootDir, name);
      mkdirSync(pluginData, { recursive: true });
      const root = realpathSync(pluginDir);
      return Promise.all(
        Object.entries(config.mcpServers).map(([serverName, cfg]) =>
          connectServer(pluginName, serverName, root, pluginData, cfg),
        ),
      );
    },

    deactivatePlugin: async (name) => {
      const keys = [...configs.keys()].filter((key) => key.startsWith(`${pluginOwner(name)}/`));
      await Promise.all(
        keys.map((key) => {
          statuses.delete(key);
          configs.delete(key);
          return closeServer(key);
        }),
      );
    },

    activateUserServer: async (serverName, cfg, enabled = true) => {
      const pluginData = join(options.pluginStateRootDir, USER_MCP_OWNER, serverName);
      mkdirSync(pluginData, { recursive: true });
      const key = serverKey(USER_MCP_OWNER, serverName);
      if (!enabled) {
        const closed = closeServer(key);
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
        await closed;
        return disabledStatus;
      }
      return connectServer(USER_MCP_OWNER, serverName, pluginData, pluginData, cfg, "user", true);
    },

    deactivateUserServer: async (serverName) => {
      const key = serverKey(USER_MCP_OWNER, serverName);
      statuses.delete(key);
      configs.delete(key);
      await closeServer(key);
    },

    reconnectServer: async (pluginName, serverName) => {
      const key = serverKey(pluginName, serverName);
      const saved = configs.get(key);
      if (!saved || statuses.get(key)?.status === "disabled") return null;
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
      const structured = structuredContentSchema.safeParse(result.structuredContent);
      return {
        content: textParts,
        isError: Boolean(result.isError),
        ...(structured.success ? { structuredContent: structured.data } : {}),
      };
    },

    closeAll: async () => {
      configs.clear();
      statuses.clear();
      await Promise.all([...servers.keys(), ...connecting.keys()].map(closeServer));
      toolsByName.clear();
    },
  };
}
