import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_SCHEMA_URL,
} from "@coco/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createMcpHost,
  loadMcpConfigFromDir,
  resolveServerCwd,
  substitutePluginVars,
} from "../src/domain/mcp-host.js";
import {
  createPluginHooksRegistry,
  loadHooksConfigFromDir,
  runHookHandler,
} from "../src/domain/plugin-hooks.js";
import { McpConfigSchema, parsePluginManifest } from "../src/domain/plugin-manifest.js";
import { resolvePluginCommand } from "../src/domain/plugin-paths.js";

let root: string;
let data: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "coco-contract-"));
  data = join(root, "data");
  mkdirSync(data);
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});
const write = (name: string, config: unknown) =>
  writeFileSync(join(root, name + ".json"), JSON.stringify(config));
const handler = (source: string) => ({ command: "node", args: ["-e", source] });
const result = (value: unknown) => handler(`console.log(${JSON.stringify(JSON.stringify(value))})`);

it("keeps raw MCP connection errors out of diagnostics and audit records", async () => {
  const audit = { record: vi.fn(() => "id"), listRecent: () => [], listFiltered: () => [] };
  const terminal = vi.spyOn(console, "info").mockImplementation(() => {});
  const host = createMcpHost({ pluginStateRootDir: data, audit });
  try {
    const canary = "fake-token-mcp-marker";
    const result = await host.activateUserServer("broken", {
      type: "stdio",
      command: `missing-${canary}`,
      args: [],
    });
    expect(result.status).toBe("error");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "mcp.server_error",
        detail: expect.objectContaining({ event: "mcp.connect_failed" }),
      }),
    );
    expect(JSON.stringify(terminal.mock.calls)).toContain("mcp.connect_failed");
    expect(JSON.stringify([terminal.mock.calls, audit.record.mock.calls])).not.toContain(canary);
  } finally {
    terminal.mockRestore();
    await host.closeAll();
  }
});

it("refreshes paged MCP lists atomically, coalesces changes and retires stale descriptors", async () => {
  const host = createMcpHost({ pluginStateRootDir: data });
  try {
    const status = await host.activateUserServer("changing", {
      type: "stdio",
      command: "node",
      args: [join(import.meta.dirname, "fixtures/portable-mcp.mjs")],
    });
    expect(status.status).toBe("connected");
    const [first, second] = host.listTools();
    if (!first || !second) throw Error("missing tools");
    await host.callTool(first.toolName, { change: true });
    await vi.waitFor(
      () => expect(host.listTools().map((t) => t.originalName)).toEqual(["updated_2", "echo.two"]),
      { timeout: 2500 },
    );
    expect(host.findTool(first.toolName)).toBeUndefined();
    expect(host.findTool(second.toolName)).not.toBe(second);
    expect(second.risk).toBe("read");
    expect(host.findTool(second.toolName)?.risk).toBe("write");
    expect(host.listStatus()[0]?.toolCount).toBe(2);
    await host.callTool(second.toolName, { change: true });
    await vi.waitFor(() => expect(host.listStatus()[0]?.status).toBe("error"));
    expect(host.listTools()).toEqual([]);
    await host.deactivateUserServer("changing");
    expect(host.listStatus()).toEqual([]);
  } finally {
    await host.closeAll();
  }
});

it("keeps opaque metadata, ignores unknown keys and rejects malformed identities and extension envelopes", () => {
  const manifest = {
    $schema: AGENT_PLUGIN_SCHEMA_URL,
    name: "x",
    version: "nightly",
    homepage: "not a URL",
    description: "x".repeat(600),
  };
  expect(
    parsePluginManifest({ ...manifest, permissions: { commands: ["node"] } }),
  ).not.toHaveProperty("permissions");
  expect(parsePluginManifest(manifest)).toMatchObject({
    version: "nightly",
    description: manifest.description,
  });
  for (const bad of [
    { name: " x" },
    { name: "x--x" },
    { author: { id: 1 } },
    { keywords: [2] },
    { extensions: { unknown: [] } },
    { $schema: "https://agent-plugins.org/schemas/2/plugin.schema.json" },
  ]) {
    expect(() => parsePluginManifest({ ...manifest, ...bad })).toThrow();
  }
});

it("rejects invalid outer configs but isolates invalid siblings", () => {
  write("mcp", { $schema: AGENT_PLUGIN_MCP_SCHEMA_URL, mcpServers: {}, extra: 1 });
  write("hooks", { $schema: AGENT_PLUGIN_HOOKS_SCHEMA_URL.replace("1.1.0", "1.0.0"), hooks: {} });
  expect(() => loadMcpConfigFromDir(root)).toThrow();
  expect(() => loadHooksConfigFromDir(root)).toThrow();
  write("mcp", {
    $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
    mcpServers: {
      a: { type: "stdio", command: "node" },
      b: { type: "stdio", command: "../node" },
      c: { type: "sse", url: "https://example.org", extensions: { x: 1 } },
    },
  });
  expect(Object.keys(loadMcpConfigFromDir(root)?.mcpServers ?? {})).toEqual(["a"]);
});

it("does not re-expand introduced text, mix cwd roots or follow an escaping junction", () => {
  const placeholder = (name: string) => "$" + "{PLUGIN_" + name + "}";
  expect(
    substitutePluginVars(placeholder("ROOT") + placeholder("DATA"), placeholder("DATA"), "$&"),
  ).toEqual(placeholder("DATA") + "$&");
  const plugin = join(root, "pkg");
  mkdirSync(plugin);
  symlinkSync(data, join(plugin, "out"), "junction");
  expect(() => resolveServerCwd("./out", plugin, data)).toThrow();
  expect(() => resolveServerCwd(placeholder("DATA") + "/../pkg", plugin, data)).toThrow();
  expect(() => resolveServerCwd("./../data", plugin, data)).toThrow();
  writeFileSync(join(plugin, "binary"), "");
  expect(resolvePluginCommand("./binary", ["two words"], plugin)).toMatchObject({
    command: join(plugin, "binary"),
    args: ["two words"],
  });
});

it("combines decisions only after every handler receives the same closed input", async () => {
  const hooks = createPluginHooksRegistry({ pluginStateRootDir: data });
  const input = {
    session_id: "session",
    cwd: root,
    tool_name: "x",
    tool_input: {},
    tool_use_id: "id",
  };
  write("hooks", {
    $schema: AGENT_PLUGIN_HOOKS_SCHEMA_URL,
    hooks: {
      PreToolUse: [
        result({ decision: "deny", reason: "denied" }),
        handler(
          "require('fs').writeFileSync('seen',require('fs').readFileSync(0));console.log(JSON.stringify({decision:'allow'}))",
        ),
      ],
      UserPromptSubmit: [
        result({ additional_context: "discard" }),
        result({ decision: "deny", reason: "blocked" }),
      ],
      SessionStart: [
        result({ additional_context: "ok" }),
        result({ additional_context: "skip", unknown: 1 }),
      ],
    },
  });
  hooks.registerPlugin("example", root);
  expect(await hooks.runEvent("PreToolUse", input)).toEqual({
    additionalContexts: [],
    blockReason: "denied",
  });
  expect(JSON.parse(readFileSync(join(root, "seen"), "utf8"))).toEqual({
    ...input,
    hook_event_name: "PreToolUse",
  });
  expect(await hooks.runEvent("UserPromptSubmit", { prompt: "hidden" })).toEqual({
    additionalContexts: [],
    blockReason: "blocked",
  });
  expect(await hooks.runEvent("SessionStart", {})).toEqual({ additionalContexts: ["ok"] });
});

it("ignores non-zero exits, wrong event outputs, oversized and invalid UTF-8 results", async () => {
  const run = (command: ReturnType<typeof handler>, timeoutMs = 1500) =>
    runHookHandler({
      handler: command,
      payload: { hook_event_name: "PreToolUse" },
      pluginDir: root,
      pluginDataDir: data,
      timeoutMs,
    });
  expect(await run(result({ decision: "allow" }))).toMatchObject({ allow: true });
  for (const invalid of [
    result({ decision: "block", reason: "x" }),
    result({}),
    result({ decision: "allow", reason: "x" }),
    result({ decision: "deny", reason: "" }),
    handler("process.exit(2)"),
    handler("process.stdout.write(Buffer.from([255]))"),
    handler("process.stdout.write(' '.repeat(300000))"),
  ]) {
    const response = await run(invalid);
    expect(response.failed).toBe(true);
    expect(response.blockReason).toBeUndefined();
  }
  expect(await run(handler("setTimeout(()=>{},10000)"), 50)).toMatchObject({
    timedOut: true,
    failed: true,
  });
});

it("enforces absolute secure endpoints, unique valid headers, and literal header values", async () => {
  const http = { type: "streamable-http", url: "https://example.org/mcp" };
  const valid = (fields: object) =>
    McpConfigSchema.safeParse({
      $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
      mcpServers: { a: { ...http, ...fields } },
    }).success;
  for (const url of [
    "https://example.org/#",
    "http://example.org",
    "https://a:b@example.org",
    "ftp://localhost",
    "/relative",
    "http://localhost.evil",
  ])
    expect(valid({ url })).toBe(false);
  for (const url of [
    "http://127.0.0.2",
    "http://[::1]",
    "http://localhost",
    "https://example.org/path?q=x@y",
  ])
    expect(valid({ url })).toBe(true);
  for (const headers of [{ x: "one", X: "two" }, { "bad key": "x" }, { name: "a\nb" }])
    expect(valid({ headers })).toBe(false);
  const seen: Headers[] = [];
  const fetchMock = vi.fn(async (_: unknown, init: RequestInit) => {
    seen.push(new Headers(init.headers));
    return new Response(null, { status: 307, headers: { location: "https://other.test/private" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  const host = createMcpHost({ pluginStateRootDir: data });
  const literal = "$" + "{PLUGIN_ROOT}";
  write("mcp", {
    $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
    mcpServers: { http: { ...http, headers: { "X-Literal": literal, Accept: "wrong" } } },
  });
  try {
    const [status] = await host.activatePlugin("demo", root);
    expect(status?.status).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen[0]?.get("X-Literal")).toBe(literal);
    expect(seen[0]?.get("Accept")).toContain("application/json");
    await host.activateUserServer("disabled", { type: "stdio", command: "node" }, false);
    expect(await host.reconnectServer("user", "disabled")).toBeNull();
  } finally {
    await host.closeAll();
  }
});
