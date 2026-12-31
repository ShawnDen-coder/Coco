import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";

// Exercise Pi's actual tool loadout and receipt formatting, not model tool selection.
it("refreshes domain tools alongside MCP in an existing session and returns the requested hours", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-selection-"));
  const runtime = await createCocoRuntime(
    loadAndStripEnv({ DATA_DIR: dir, DEEPSEEK_API_KEY: "fixture-only" }, {}),
  );
  const { bridge, pluginHost, mcpHost } = runtime.services;
  const generic = "mcp_user_web_fetch";
  const current = "studio_weather_current";
  const requests: Array<{
    tools: { function: { name: string; description: string } }[];
    messages: { role: string; content: string }[];
  }> = [];
  const transport: typeof fetch = async (_, init) => {
    const request = JSON.parse(String(init?.body));
    requests.push(request);
    const call =
      requests.length === 2 &&
      request.tools.some((t: { function: { name: string } }) => t.function.name === current);
    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id: "weather-1",
              type: "function",
              function: { name: current, arguments: JSON.stringify({ city: "深圳", hours: 48 }) },
            },
          ],
        }
      : { content: "done" };
    const chunk = { choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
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
  const list = vi.spyOn(mcpHost, "listTools").mockReturnValue([
    {
      toolName: generic,
      originalName: "fetch",
      serverName: "web",
      pluginName: "user",
      risk: "read",
      description: "Fetch a URL",
      inputSchema: { type: "object", properties: { url: { type: "string" } } },
    },
  ]);
  try {
    const model = bridge.listModels()[0];
    if (!model) throw Error("missing fixture model");
    await bridge.selectModel({ ...model, sessionId: bridge.getSnapshot().sessionId });
    const send = async (enabledMcpServers?: string[]) => {
      const first = requests.length;
      await bridge.send({
        text: "深圳未来 48 小时什么时候下雨？",
        mode: "auto",
        capabilities: { genui: "none", enabledMcpServers },
      });
      await vi.waitFor(() => expect(bridge.getSnapshot().status).toBe("idle"), { timeout: 5000 });
      const names = requests[first]?.tools.map((t) => t.function.name) ?? [];
      expect(new Set(names).size).toBe(names.length);
      return names;
    };
    expect(await send()).toContain(generic);
    expect(requests[0]?.messages.find((m) => m.role === "system")?.content).toContain("robots.txt");
    const root = join(import.meta.dirname, "../../plugin-weather");
    const { createWeatherServerFacet } = await import(pathToFileURL(join(root, "server.js")).href);
    const series = Array.from({ length: 48 }, (_, i) =>
      new Date(Date.UTC(2026, 1, 18, 8 + i)).toISOString().slice(0, 16),
    );
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        timezone: "Asia/Shanghai",
        current: { time: "2026-02-18T08:15", temperature_2m: 19.1 },
        hourly: {
          time: series,
          temperature_2m: series.map(() => 19.1),
          precipitation_probability: series.map(() => 80),
          precipitation: series.map(() => 1.2),
          wind_speed_10m: series.map(() => 12.4),
          weather_code: series.map(() => 61),
        },
      }),
    }));
    const manifest = pluginHost.loadManifestFromDir(root, { allowReserved: true });
    pluginHost.activate(manifest, createWeatherServerFacet({ fetchImpl }), { allowReserved: true });
    const names = await send();
    expect(names).toContain(current);
    expect(names).toContain(generic);
    const system = requests[1]?.messages.find((m) => m.role === "system")?.content;
    expect(system).toContain("cli_catalog");
    expect(system).toContain("generic URL");
    expect(system).toContain(current);
    expect(
      requests[1]?.tools.find((t) => t.function.name === current)?.function.description,
    ).toContain("逐小时");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const tool = bridge
      .getSnapshot()
      .messages.flatMap((m) => m.toolCalls ?? [])
      .find((t) => t.toolName === current);
    const receipt = JSON.parse(tool?.output ?? "null");
    expect(receipt.preview.hourly.time).toEqual(series);
    expect(receipt.preview.hourly.precipitationMm[47]).toBe(1.2);
    expect(receipt.preview.hourly.windKmh[47]).toBe(12.4);
    pluginHost.setEnabled(manifest.name, false);
    const disabled = await send();
    expect(disabled).not.toContain(current);
    expect(disabled).toContain(generic);
    const disabledPrompt = requests.at(-1)?.messages.find((m) => m.role === "system")?.content;
    expect(disabledPrompt).not.toContain(current);
    expect(disabledPrompt).not.toContain("Direct read-only plugin tools");
    pluginHost.setEnabled(manifest.name, true);
    const filtered = await send([]);
    expect(filtered).toContain(current);
    expect(filtered).not.toContain(generic);
    expect(requests.at(-1)?.messages.find((m) => m.role === "system")?.content).toContain(current);
  } finally {
    list.mockRestore();
    spy.mockRestore();
    await runtime.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}, 20000);
