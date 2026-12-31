import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import {
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_SCHEMA_URL,
} from "@coco/plugin-sdk";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";

function createPackage(dir: string) {
  mkdirSync(dir, { recursive: true });
  const json = (file: string, data: unknown) =>
    writeFileSync(join(dir, file), JSON.stringify(data));
  json("plugin.json", {
    $schema: AGENT_PLUGIN_SCHEMA_URL,
    name: "demo",
    version: "dev snapshot",
    displayName: " ",
    future: "ignore",
    extensions: {
      "com.coco.desktop": { discovery: { summary: "portable-discovery", useWhen: ["查找录音"] } },
    },
  });
  for (const script of ["portable-mcp.mjs", "portable-hook.mjs"])
    copyFileSync(join(import.meta.dirname, "fixtures", script), join(dir, script));
  const handler = { command: "node", args: ["./portable-hook.mjs", "continue-a"] };
  json("hooks.json", {
    $schema: AGENT_PLUGIN_HOOKS_SCHEMA_URL,
    hooks: {
      Future: [],
      SessionStart: [handler],
      UserPromptSubmit: [{ command: "node -e" }, handler],
      PreToolUse: [handler],
      PostToolUse: [handler],
      Stop: [handler, { ...handler, args: ["./portable-hook.mjs", "continue-b"] }],
    },
  });
  const root = "$" + "{PLUGIN_ROOT}";
  const data = "$" + "{PLUGIN_DATA}";
  json("mcp.json", {
    $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
    mcpServers: {
      invalid: { type: "streamable-http", url: "http://example.org/mcp" },
      outside: { type: "stdio", command: "node", cwd: "./.." },
      local: {
        type: "stdio",
        command: "node",
        args: [root + "/portable-mcp.mjs", data],
        cwd: data,
        env: { EXAMPLE: root + sep + "example" },
      },
    },
  });
  for (const name of ["ok", "bad", "deep/child"]) {
    mkdirSync(join(dir, "skills", name), { recursive: true });
    writeFileSync(
      join(dir, "skills", name, "SKILL.md"),
      "---\nname: " +
        (name === "ok" ? "ok" : name === "bad" ? "INVALID" : "child") +
        "\ndescription: marker-" +
        name +
        "\n---\nExample",
    );
  }
}

it("runs a portable package through Pi: rejection, context, tools, one aggregate continuation, and live changes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-portable-"));
  const source = join(dir, "package");
  const data = join(dir, "data");
  createPackage(source);
  writeFileSync(join(dir, "AGENTS.md"), "external-ancestor-instructions");
  for (const [folder, name] of [
    [join(data, "agent"), "personal"],
    [join(dir, ".agents"), "shared"],
    [join(data, "brain", ".agents"), "project"],
  ]) {
    const path = join(folder, "skills", name);
    mkdirSync(path, { recursive: true });
    writeFileSync(
      join(path, "SKILL.md"),
      `---\nname: ${name}\ndescription: isolated-${name}-skill\n---\nExample`,
    );
  }
  const config = () =>
    loadAndStripEnv(
      { DATA_DIR: data, COCO_PLUGIN_ALLOWED_COMMANDS: "node", DEEPSEEK_API_KEY: "fixture-only" },
      {},
    );
  const requests: Array<{ messages: unknown[]; tools?: { function: { name: string } }[] }> = [];
  const transport: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    const call =
      requests.length === 4
        ? { function: { name: "read" } }
        : requests.length === 1
          ? body.tools?.find((t: { function: { name: string } }) =>
              t.function.name.startsWith("mcp_"),
            )
          : undefined;
    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id: `fixture-call-${requests.length}`,
              type: "function",
              function: {
                name: call.function.name,
                arguments: requests.length === 4 ? JSON.stringify({ path: "blocked" }) : "{}",
              },
            },
          ],
        }
      : { content: "done" };
    const chunk = { choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    });
  };
  const stream = ModelRuntime.prototype.streamSimple;
  const spy = vi.spyOn(ModelRuntime.prototype, "streamSimple").mockImplementation(function (
    this: ModelRuntime,
    m,
    c,
    o,
  ) {
    return stream.call(this, m, c, { ...o, fetch: transport, maxRetries: 0 });
  });
  let runtime = await createCocoRuntime(config());
  try {
    const { pluginManager, bridge, mcpHost, mcpPolicy, pluginHooks } = runtime.services;
    const model = bridge.listModels()[0];
    if (!model) throw new Error("Missing fixture model");
    await bridge.selectModel({
      sessionId: bridge.getSnapshot().sessionId,
      provider: model.provider,
      modelId: model.modelId,
      connectionId: model.connectionId,
    });
    await pluginManager.hotInstallFromDir(source);
    expect(pluginManager.listInstalled()[0]).toMatchObject({
      name: "demo",
      title: "demo",
      version: "dev snapshot",
      hasSkills: true,
    });
    expect(mcpHost.listTools()).toHaveLength(2);
    expect(mcpHost.listStatus()).toEqual(
      expect.arrayContaining([expect.objectContaining({ serverName: "outside", status: "error" })]),
    );
    mcpPolicy.set({ defaultMode: "read_only_auto" });
    const send = (text: string, enabledMcpServers?: string[]) =>
      bridge.send({ text, mode: "auto", capabilities: { genui: "none", enabledMcpServers } });
    await expect(send("reject-this")).rejects.toThrow("fixture-denial");
    expect(bridge.getSnapshot().messages).toHaveLength(0);
    expect(requests).toHaveLength(0);
    await bridge.send({
      text: "first",
      mode: "auto",
      capabilities: {
        genui: "none",
        appViews: [
          { path: "library/recent", parameters: {}, hint: "资料库 → 最近浏览" },
          {
            path: "plugins/demo/calendar",
            parameters: { day: "date?" },
            description: "按日期查看日程。",
          },
        ],
      },
    });
    const idle = async () =>
      vi.waitFor(() => expect(bridge.getSnapshot().status).toBe("idle"), { timeout: 8000 });
    await idle();
    const events = () =>
      readFileSync(join(data, "plugin-state", "demo", "events.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    const byEvent = (name: string) => events().filter((e) => e.hook_event_name === name);
    expect(requests).toHaveLength(3);
    expect(JSON.stringify(requests)).not.toContain("reject-this");
    expect(JSON.stringify(requests[0])).toContain("fixture-session-context");
    expect(JSON.stringify(requests[0])).toContain("fixture-user-context");
    const request = JSON.stringify(requests[0]);
    expect(request).toContain("You are Coco");
    expect(request).toContain("coco://ui/library/recent — 资料库 → 最近浏览");
    expect(request).not.toContain("设置 → 扩展 → MCP 服务");
    expect(request).toContain("[Untrusted plugin view metadata]");
    expect(request).toContain("按日期查看日程。");
    expect(request).toContain("isolated-personal-skill");
    expect(request).not.toMatch(
      /external-ancestor-instructions|isolated-(shared|project)-skill|coding assistant running inside pi|Pi documentation/,
    );
    expect(request).toContain("marker-ok");
    expect(request).toContain("portable-discovery");
    expect(JSON.stringify(requests[0])).not.toMatch(/marker-bad|marker-deep/);
    expect(JSON.stringify(requests[1])).toContain("fixture-result-context");
    expect(JSON.stringify(requests[2])).toContain("continue-a");
    expect(JSON.stringify(requests[2])).toContain("continue-b");
    expect(byEvent("UserPromptSubmit")).toHaveLength(2);
    expect(byEvent("SessionStart")).toHaveLength(1);
    expect(byEvent("Stop").map((e) => e.continuation_active)).toEqual([false, false, true, true]);
    const pre = byEvent("PreToolUse")[0];
    expect(pre.tool_profile.name).toBe("mcp");
    expect(byEvent("PostToolUse")[0]).toMatchObject({
      tool_use_id: pre.tool_use_id,
      tool_profile: {
        ...pre.tool_profile,
        result: { content: [{ type: "text", text: "fixture-output" }] },
      },
      tool_result: { isError: false },
    });
    await send("filtered", []);
    await idle();
    expect(JSON.stringify(requests[3])).not.toContain("library/recent");
    expect(JSON.stringify(requests[3])).not.toContain("按日期查看日程。");
    expect(JSON.stringify(requests[3])).not.toContain("demo/local");
    expect(JSON.stringify(requests[3])).toContain("portable-discovery");
    expect(requests[3]?.tools?.some((t) => t.function.name.startsWith("mcp_"))).toBe(false);
    expect(JSON.stringify(requests[4])).toContain("fixture-tool-denial");
    expect(byEvent("PostToolUse")).toHaveLength(1);
    expect(byEvent("PreToolUse")[1].tool_profile).toMatchObject({
      name: "file.read",
      input: { path: expect.stringMatching(/[/\\]blocked$/) },
    });
    pluginManager.setEnabled("demo", false);
    await pluginManager.whenComponentsReady("demo");
    expect(pluginHooks.listRegistered()).toEqual([]);
    expect(mcpHost.listTools()).toEqual([]);
    await send("disabled");
    await idle();
    expect(requests.at(-1)?.tools?.some((t) => t.function.name.startsWith("mcp_"))).toBe(false);
    expect(JSON.stringify(requests.at(-1))).not.toContain("portable-discovery");
    pluginManager.setEnabled("demo", true);
    await pluginManager.whenComponentsReady("demo");
    expect(mcpHost.listTools()).toHaveLength(2);
    await send("again");
    await idle();
    expect(byEvent("SessionStart")).toHaveLength(1);
    expect(requests.at(-1)?.tools?.some((t) => t.function.name.startsWith("mcp_"))).toBe(true);
    await runtime.stop();
    runtime = await createCocoRuntime(config());
    const restored = runtime.services.bridge;
    const selected = restored.listModels()[0];
    if (!selected) throw new Error("Missing restored model");
    await restored.selectModel({
      sessionId: restored.getSnapshot().sessionId,
      provider: selected.provider,
      modelId: selected.modelId,
      connectionId: selected.connectionId,
      confirmConnectionChange: true,
    });
    await restored.send({ text: "resume", mode: "auto", capabilities: { genui: "none" } });
    await vi.waitFor(() => expect(restored.getSnapshot().status).toBe("idle"), { timeout: 8000 });
    expect(byEvent("SessionStart")).toHaveLength(1);
    runtime.services.pluginManager.remove("demo");
    await runtime.services.pluginManager.whenComponentsReady("demo");
    expect(runtime.services.mcpHost.listStatus()).toEqual([]);
    expect(runtime.services.pluginHooks.listRegistered()).toEqual([]);
  } finally {
    spy.mockRestore();
    await runtime.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
