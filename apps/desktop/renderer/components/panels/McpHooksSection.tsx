import {
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { McpLogo } from "@/components/McpLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { orpc } from "@/lib/orpc";
import { MCP_SERVERS_CHANGED } from "@/lib/session-mcp";
import { cn } from "@/lib/utils";
import { SettingRow } from "@/settings/controls";

type McpApprovalMode = "always_ask" | "read_only_auto" | "allow_all";
type OverrideMode = "inherit" | McpApprovalMode;
type McpTransportType = "stdio" | "streamable-http" | "sse";
type HookEventName = "SessionStart" | "UserPromptSubmit" | "Stop" | "PreToolUse" | "PostToolUse";

interface McpApprovalPolicyState {
  defaultMode: McpApprovalMode;
  perPlugin?: Record<string, McpApprovalMode>;
  perServer?: Record<string, McpApprovalMode>;
}

interface McpServerStatusItem {
  pluginName: string;
  serverName: string;
  source: "plugin" | "user";
  type: McpTransportType;
  status: "connected" | "error" | "disabled";
  toolCount: number;
  error?: string;
}

interface McpToolItem {
  toolName: string;
  originalName: string;
  description: string;
  risk: "read" | "write" | "destructive";
}

interface HookEntryItem {
  id: string;
  source: "plugin" | "user";
  pluginName?: string;
  eventName: HookEventName;
  command: string;
  args: string[];
  enabled: boolean;
}

interface UserMcpServerItem {
  name: string;
  enabled: boolean;
  config:
    | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> }
    | { type: "streamable-http" | "sse"; url: string; headers?: Record<string, string> };
}

const MODE_LABELS: Record<McpApprovalMode, string> = {
  always_ask: "每次询问",
  read_only_auto: "只读自动放行",
  allow_all: "全部自动放行",
};

const OVERRIDE_LABELS: Record<OverrideMode, string> = {
  inherit: "继承默认",
  ...MODE_LABELS,
};

const HOOK_EVENTS: HookEventName[] = [
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "SessionStart",
  "Stop",
];

const RISK_BADGE_TONE: Record<McpToolItem["risk"], "success" | "warning" | "danger"> = {
  read: "success",
  write: "warning",
  destructive: "danger",
};

function isMcpApprovalMode(value: unknown): value is McpApprovalMode {
  return value === "always_ask" || value === "read_only_auto" || value === "allow_all";
}

function isOverrideMode(value: unknown): value is OverrideMode {
  return value === "inherit" || isMcpApprovalMode(value);
}

function parseSpaceArgs(raw: string): string[] {
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((value) => typeof value === "string"))
        return parsed;
    } catch {
      /* Not a JSON argument array. */
    }
  }
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match = re.exec(raw);
  while (match !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
    match = re.exec(raw);
  }
  return tokens.filter(Boolean);
}

function parseEnvLines(raw: string): Record<string, string> | undefined {
  const env: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key) env[key] = val;
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

function shortHookLabel(command: string, args: string[]): string {
  const target = args[0] ?? command;
  const segments = target.replaceAll("\\", "/").split("/");
  const base = segments[segments.length - 1] || target;
  return args.length > 1 ? `${base} …` : base;
}

/**
 * Calm interactive MCP & Hooks management sections inside `Settings -> Extensions`.
 * Follows the same 2-line left identity + collapsible config drawer pattern as `PluginsTab`.
 */
type HookPanelProps = {
  hooks: HookEntryItem[];
  loaded: boolean;
  busyKey: string | null;
  setBusyKey: (key: string | null) => void;
  setError: (message: string | null) => void;
  loadData: () => Promise<void>;
};
function HookPanel({ hooks, loaded, busyKey, setBusyKey, setError, loadData }: HookPanelProps) {
  // Add Hook form state
  const [hookFormOpen, setHookFormOpen] = useState(false);
  const [hookEvent, setHookEvent] = useState<HookEventName>("UserPromptSubmit");
  const [hookCommand, setHookCommand] = useState("");
  const [hookArgs, setHookArgs] = useState("");
  const handleSaveHook = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = hookCommand.trim();
    if (!cmd) {
      setError("请填写 Hook 命令");
      return;
    }
    setBusyKey("save:hook");
    setError(null);
    try {
      await orpc.mcp.saveUserHook({
        eventName: hookEvent,
        command: cmd,
        args: hookArgs.trim() ? parseSpaceArgs(hookArgs) : [],
        enabled: true,
      });
      setHookFormOpen(false);
      setHookCommand("");
      setHookArgs("");
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存 Hook 失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleHook = async (hook: HookEntryItem, nextEnabled: boolean) => {
    setBusyKey(`hook:${hook.id}`);
    setError(null);
    try {
      await orpc.mcp.saveUserHook({
        id: hook.id,
        eventName: hook.eventName,
        command: hook.command,
        args: hook.args,
        enabled: nextEnabled,
      });
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "切换 Hook 状态失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveHook = async (id: string) => {
    setBusyKey(`remove-hook:${id}`);
    setError(null);
    try {
      await orpc.mcp.removeUserHook({ id });
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除 Hook 失败");
    } finally {
      setBusyKey(null);
    }
  };
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-caption font-medium text-muted-foreground">Hooks</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setHookFormOpen((open) => !open)}
          className="h-6 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          添加 Hook
        </Button>
      </div>

      <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-muted/20 px-3.5">
        {hookFormOpen && (
          <form onSubmit={handleSaveHook} className="space-y-2.5 py-3">
            <div className="grid gap-2 sm:grid-cols-[170px_140px_1fr]">
              <Select
                value={hookEvent}
                onValueChange={(v) => {
                  if (HOOK_EVENTS.includes(v as HookEventName)) setHookEvent(v as HookEventName);
                }}
              >
                <SelectTrigger size="sm" aria-label="Hook 事件" className="h-8 w-full">
                  <SelectValue>{hookEvent}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {HOOK_EVENTS.map((ev) => (
                    <SelectItem key={ev} value={ev}>
                      {ev}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label="Hook 命令"
                placeholder="node"
                value={hookCommand}
                onChange={(e) => setHookCommand(e.target.value)}
                className="h-8 font-mono text-footnote"
              />
              <Input
                aria-label="Hook 参数"
                placeholder="./hook-guard.mjs"
                value={hookArgs}
                onChange={(e) => setHookArgs(e.target.value)}
                className="h-8 font-mono text-footnote"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setHookFormOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" disabled={busyKey !== null}>
                保存
              </Button>
            </div>
          </form>
        )}

        {!loaded ? (
          <SettingRow
            icon={Webhook}
            label="Hooks"
            control={<span className="text-footnote text-muted-foreground">加载中…</span>}
          />
        ) : hooks.length === 0 ? (
          <SettingRow
            icon={Webhook}
            label="Hooks"
            control={<span className="text-footnote text-muted-foreground">暂无已注册 Hook</span>}
          />
        ) : (
          hooks.map((hook) => {
            const fullCmd = [hook.command, ...hook.args].join(" ");
            return (
              <div key={hook.id} className="flex items-center justify-between gap-3 py-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Webhook
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-subheadline font-medium text-foreground">
                        {hook.eventName}
                      </span>
                      {hook.source === "plugin" && hook.pluginName && (
                        <span className="truncate text-caption text-muted-foreground">
                          {hook.pluginName}
                        </span>
                      )}
                    </div>
                    <div
                      title={fullCmd}
                      data-text-selectable
                      className="truncate font-mono text-caption text-muted-foreground"
                    >
                      {shortHookLabel(hook.command, hook.args)}
                    </div>
                  </div>
                </div>
                {hook.source === "user" && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="删除"
                      aria-label={`删除 ${hook.eventName} Hook`}
                      disabled={busyKey !== null}
                      onClick={() => void handleRemoveHook(hook.id)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <Switch
                      size="sm"
                      checked={hook.enabled}
                      disabled={busyKey !== null}
                      aria-label={`启用 ${hook.eventName} Hook`}
                      onCheckedChange={(checked) => void handleToggleHook(hook, checked)}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
export function McpHooksSection({
  refreshToken = 0,
  focusOnMount = false,
}: {
  refreshToken?: number;
  focusOnMount?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The plugin list above this section is asynchronous. Navigate only once it has mounted.
  useLayoutEffect(() => {
    const heading = headingRef.current;
    if (!focusOnMount || !heading) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: "instant" });
  }, [focusOnMount]);

  const [policy, setPolicy] = useState<McpApprovalPolicyState>({ defaultMode: "always_ask" });
  const [servers, setServers] = useState<McpServerStatusItem[]>([]);
  const [userServers, setUserServers] = useState<UserMcpServerItem[]>([]);
  const [hooks, setHooks] = useState<HookEntryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Per-server expandable drawer (settings + tools)
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});
  const [toolsByServer, setToolsByServer] = useState<Record<string, McpToolItem[]>>({});

  // Add/Edit MCP server form state
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [editingServerName, setEditingServerName] = useState<string | null>(null);
  const [serverName, setServerName] = useState("");
  const [serverType, setServerType] = useState<McpTransportType>("streamable-http");
  const [serverUrl, setServerUrl] = useState("");
  const [serverCommand, setServerCommand] = useState("");
  const [serverArgs, setServerArgs] = useState("");
  const [serverEnv, setServerEnv] = useState("");

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [nextPolicy, nextStatus, nextUserServers] = await Promise.all([
        orpc.mcp.getPolicy(),
        orpc.mcp.status(),
        orpc.mcp.listUserServers(),
      ]);
      setPolicy(nextPolicy);
      setServers(nextStatus.servers);
      setHooks(nextStatus.hooks ?? []);
      setUserServers(nextUserServers as UserMcpServerItem[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载 MCP 与 Hooks 状态失败");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshToken;
    void loadData();
    window.addEventListener(MCP_SERVERS_CHANGED, loadData);
    return () => window.removeEventListener(MCP_SERVERS_CHANGED, loadData);
  }, [loadData, refreshToken]);

  const resetMcpForm = () => {
    setMcpFormOpen(false);
    setEditingServerName(null);
    setServerName("");
    setServerType("streamable-http");
    setServerUrl("");
    setServerCommand("");
    setServerArgs("");
    setServerEnv("");
  };

  const openEditServer = (entry: UserMcpServerItem) => {
    setError(null);
    setEditingServerName(entry.name);
    setServerName(entry.name);
    if (entry.config.type === "stdio") {
      setServerType("stdio");
      setServerCommand(entry.config.command);
      const args = entry.config.args ?? [];
      setServerArgs(
        args.some((arg) => !arg || /[\s"']/.test(arg)) ? JSON.stringify(args) : args.join(" "),
      );
      setServerEnv(
        Object.entries(entry.config.env ?? {})
          .map(([k, v]) => `${k}=${v}`)
          .join("\n"),
      );
      setServerUrl("");
    } else {
      setServerType(entry.config.type);
      setServerUrl(entry.config.url);
      setServerCommand("");
      setServerArgs("");
      setServerEnv("");
    }
    setMcpFormOpen(true);
  };

  const savePolicy = async (next: McpApprovalPolicyState) => {
    const previous = policy;
    setPolicy(next);
    setBusyKey("__policy__");
    setError(null);
    try {
      setPolicy(await orpc.mcp.setPolicy(next));
    } catch (cause) {
      setPolicy(previous);
      setError(cause instanceof Error ? cause.message : "保存 MCP 审批策略失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleServerModeChange = (serverKey: string, next: OverrideMode) => {
    const nextPerServer = { ...policy.perServer };
    if (next === "inherit") delete nextPerServer[serverKey];
    else nextPerServer[serverKey] = next;
    const { perServer: _prev, ...rest } = policy;
    void savePolicy(
      Object.keys(nextPerServer).length > 0 ? { ...rest, perServer: nextPerServer } : rest,
    );
  };

  const handleSaveMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = serverName.trim();
    if (!trimmedName) {
      setError("请输入 MCP 服务名称");
      return;
    }
    const config =
      serverType === "stdio"
        ? {
            type: "stdio" as const,
            command: serverCommand.trim(),
            ...(serverArgs.trim() ? { args: parseSpaceArgs(serverArgs) } : {}),
            ...(parseEnvLines(serverEnv) ? { env: parseEnvLines(serverEnv) } : {}),
          }
        : {
            type: serverType,
            url: serverUrl.trim(),
          };

    if (config.type === "stdio" && !config.command) {
      setError("stdio 模式必须填写启动命令（command）");
      return;
    }
    if (config.type !== "stdio" && !config.url) {
      setError("请填写服务 URL");
      return;
    }

    setBusyKey(`save:${trimmedName}`);
    setError(null);
    try {
      const existing = userServers.find((s) => s.name === trimmedName);
      await orpc.mcp.saveUserServer({
        name: trimmedName,
        enabled: existing?.enabled ?? true,
        config:
          existing?.config.type === config.type
            ? ({
                ...existing.config,
                ...config,
                ...(config.type === "stdio" ? { args: config.args, env: config.env } : {}),
              } as typeof config)
            : config,
      });
      resetMcpForm();
      window.dispatchEvent(new Event(MCP_SERVERS_CHANGED));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存 MCP 服务失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleUserServer = async (entry: UserMcpServerItem, nextEnabled: boolean) => {
    setBusyKey(`toggle:${entry.name}`);
    setError(null);
    try {
      await orpc.mcp.saveUserServer({
        name: entry.name,
        enabled: nextEnabled,
        config: entry.config,
      });
      window.dispatchEvent(new Event(MCP_SERVERS_CHANGED));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "切换 MCP 服务状态失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveUserServer = async (name: string) => {
    setBusyKey(`remove:${name}`);
    setError(null);
    try {
      await orpc.mcp.removeUserServer({ name });
      window.dispatchEvent(new Event(MCP_SERVERS_CHANGED));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除 MCP 服务失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleReconnect = async (pluginName: string, serverName: string) => {
    const key = `${pluginName}/${serverName}`;
    setBusyKey(`reconnect:${key}`);
    setError(null);
    try {
      await orpc.mcp.reconnectServer({ pluginName, serverName });
      window.dispatchEvent(new Event(MCP_SERVERS_CHANGED));
      if (expandedServers[key]) {
        const tools = await orpc.mcp.listServerTools({ pluginName, serverName });
        setToolsByServer((prev) => ({ ...prev, [key]: tools }));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重连 MCP 服务失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleServerExpanded = async (server: McpServerStatusItem) => {
    const key = `${server.pluginName}/${server.serverName}`;
    const next = !expandedServers[key];
    setExpandedServers((prev) => ({ ...prev, [key]: next }));
    if (next && server.status === "connected" && !toolsByServer[key]) {
      try {
        const tools = await orpc.mcp.listServerTools({
          pluginName: server.pluginName,
          serverName: server.serverName,
        });
        setToolsByServer((prev) => ({ ...prev, [key]: tools }));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "读取工具列表失败");
      }
    }
  };

  const userServerByName = new Map(userServers.map((s) => [s.name, s]));

  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" data-text-selectable className="px-1 text-footnote text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="-mx-1 scroll-mt-6 rounded px-1 text-caption font-medium text-muted-foreground focus:bg-[var(--app-link-bg)] focus:text-[var(--app-link-fg)]"
          >
            MCP 服务
          </h3>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (mcpFormOpen) resetMcpForm();
              else setMcpFormOpen(true);
            }}
            className="h-6 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            添加服务
          </Button>
        </div>

        <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-muted/20 px-3.5">
          <SettingRow
            icon={ShieldCheck}
            label="默认审批策略"
            control={
              <Select
                value={policy.defaultMode}
                disabled={!loaded || busyKey !== null}
                onValueChange={(value) => {
                  if (isMcpApprovalMode(value)) {
                    void savePolicy({ ...policy, defaultMode: value });
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label="MCP 默认审批策略" className="min-w-[132px]">
                  <SelectValue>{MODE_LABELS[policy.defaultMode]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="always_ask">每次询问</SelectItem>
                  <SelectItem value="read_only_auto">只读自动放行</SelectItem>
                  <SelectItem value="allow_all">全部自动放行</SelectItem>
                </SelectContent>
              </Select>
            }
          />

          {mcpFormOpen && (
            <form onSubmit={handleSaveMcpServer} className="space-y-2.5 py-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  aria-label="MCP 服务名称"
                  placeholder="服务名称（如 deepwiki）"
                  value={serverName}
                  disabled={editingServerName !== null}
                  onChange={(e) => setServerName(e.target.value)}
                  className="h-8 text-footnote"
                />
                <Select
                  value={serverType}
                  onValueChange={(v) => {
                    if (v === "stdio" || v === "streamable-http" || v === "sse") setServerType(v);
                  }}
                >
                  <SelectTrigger size="sm" aria-label="MCP 传输类型" className="h-8 w-full">
                    <SelectValue>{serverType}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="streamable-http">streamable-http</SelectItem>
                    <SelectItem value="stdio">stdio</SelectItem>
                    <SelectItem value="sse">sse</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {serverType !== "stdio" ? (
                <Input
                  aria-label="MCP 服务 URL"
                  placeholder="https://mcp.deepwiki.com/mcp"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  className="h-8 font-mono text-footnote"
                />
              ) : (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-[140px_1fr]">
                    <Input
                      aria-label="MCP 启动命令"
                      placeholder="node"
                      value={serverCommand}
                      onChange={(e) => setServerCommand(e.target.value)}
                      className="h-8 font-mono text-footnote"
                    />
                    <Input
                      aria-label="MCP 命令参数"
                      placeholder="-y @modelcontextprotocol/server-memory"
                      value={serverArgs}
                      onChange={(e) => setServerArgs(e.target.value)}
                      className="h-8 font-mono text-footnote"
                    />
                  </div>
                  <textarea
                    aria-label="MCP 环境变量"
                    placeholder={`可选环境变量，每行 KEY=VALUE\nMEMORY_FILE_PATH=\${PLUGIN_DATA}/memory.jsonl`}
                    value={serverEnv}
                    onChange={(e) => setServerEnv(e.target.value)}
                    rows={2}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-caption text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                  <p className="text-caption text-muted-foreground">
                    本地命令会剥离 COCO_ACCESS_TOKEN 与模型 API Key 后执行。
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-1.5">
                <Button type="button" size="sm" variant="ghost" onClick={resetMcpForm}>
                  取消
                </Button>
                <Button type="submit" size="sm" disabled={busyKey !== null}>
                  保存并连接
                </Button>
              </div>
            </form>
          )}

          {!loaded ? (
            <SettingRow
              icon={McpLogo}
              label="MCP 服务"
              control={<span className="text-footnote text-muted-foreground">加载中…</span>}
            />
          ) : servers.length === 0 ? (
            <SettingRow
              icon={McpLogo}
              label="MCP 服务"
              control={<span className="text-footnote text-muted-foreground">暂无已配置服务</span>}
            />
          ) : (
            servers.map((server) => {
              const serverKey = `${server.pluginName}/${server.serverName}`;
              const overrideValue: OverrideMode = policy.perServer?.[serverKey] ?? "inherit";
              const userEntry =
                server.source === "user" ? userServerByName.get(server.serverName) : undefined;
              const expanded = Boolean(expandedServers[serverKey]);
              const tools = toolsByServer[serverKey];
              const metaParts = [
                server.type,
                server.status === "connected"
                  ? `${server.toolCount} 工具`
                  : server.status === "disabled"
                    ? "已停用"
                    : "连接失败",
                ...(overrideValue !== "inherit" ? [OVERRIDE_LABELS[overrideValue]] : []),
              ];

              return (
                <div key={serverKey} className="py-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <McpLogo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-subheadline font-medium text-foreground">
                            {server.source === "user" ? server.serverName : serverKey}
                          </span>
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              server.status === "connected"
                                ? "bg-emerald-500"
                                : server.status === "disabled"
                                  ? "bg-zinc-400"
                                  : "bg-destructive",
                            )}
                            aria-hidden="true"
                          />
                        </div>
                        <div className="truncate font-mono text-caption text-muted-foreground tabular-nums">
                          {metaParts.join(" · ")}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "收起" : "展开"} ${server.serverName} 配置`}
                        onClick={() => void handleToggleServerExpanded(server)}
                        className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
                      >
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{expanded ? "收起" : "详情"}</span>
                      </Button>
                      {userEntry && (
                        <Switch
                          size="sm"
                          checked={userEntry.enabled}
                          disabled={busyKey !== null}
                          aria-label={`启用 ${userEntry.name}`}
                          onCheckedChange={(checked) =>
                            void handleToggleUserServer(userEntry, checked)
                          }
                        />
                      )}
                    </div>
                  </div>

                  {server.error && (
                    <p
                      data-text-selectable
                      className="mt-1 pl-6 text-caption text-destructive [overflow-wrap:anywhere]"
                    >
                      {server.error}
                    </p>
                  )}

                  {expanded && (
                    <div className="mt-2.5 space-y-2.5 pl-6 pb-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-caption text-muted-foreground">审批策略</span>
                          <Select
                            value={overrideValue}
                            disabled={busyKey !== null}
                            onValueChange={(value) => {
                              if (isOverrideMode(value)) handleServerModeChange(serverKey, value);
                            }}
                          >
                            <SelectTrigger
                              size="sm"
                              aria-label={`${serverKey} 审批策略`}
                              className="h-7 min-w-[116px] text-caption"
                            >
                              <SelectValue>{OVERRIDE_LABELS[overrideValue]}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="inherit">继承默认</SelectItem>
                              <SelectItem value="always_ask">每次询问</SelectItem>
                              <SelectItem value="read_only_auto">只读自动放行</SelectItem>
                              <SelectItem value="allow_all">全部自动放行</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyKey !== null || server.status === "disabled"}
                            onClick={() =>
                              void handleReconnect(server.pluginName, server.serverName)
                            }
                            className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
                          >
                            <RefreshCw
                              className={cn(
                                "h-3 w-3",
                                busyKey === `reconnect:${serverKey}` && "animate-spin",
                              )}
                            />
                            重连
                          </Button>
                          {userEntry && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyKey !== null}
                                onClick={() => openEditServer(userEntry)}
                                className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
                              >
                                <Pencil className="h-3 w-3" />
                                编辑
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyKey !== null}
                                onClick={() => void handleRemoveUserServer(userEntry.name)}
                                className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="h-3 w-3" />
                                删除
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      {server.status === "connected" && (
                        <div className="space-y-1">
                          {!tools ? (
                            <p className="text-caption text-muted-foreground">加载工具列表…</p>
                          ) : tools.length === 0 ? (
                            <p className="text-caption text-muted-foreground">未发现工具。</p>
                          ) : (
                            tools.map((tool) => (
                              <div
                                key={tool.toolName}
                                className="flex items-start justify-between gap-3 py-0.5 text-caption"
                              >
                                <div className="min-w-0">
                                  <span className="font-mono text-foreground/90">
                                    {tool.originalName}
                                  </span>
                                  {tool.description && (
                                    <span className="ml-2 text-muted-foreground">
                                      {tool.description}
                                    </span>
                                  )}
                                </div>
                                <Badge tone={RISK_BADGE_TONE[tool.risk]} className="shrink-0">
                                  {tool.risk}
                                </Badge>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      <HookPanel
        hooks={hooks}
        loaded={loaded}
        busyKey={busyKey}
        setBusyKey={setBusyKey}
        setError={setError}
        loadData={loadData}
      />
    </div>
  );
}
