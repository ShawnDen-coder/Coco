import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sanitizePluginToolName } from "@coco/plugin-sdk";
import type { ResourceRead, ResourceReadResult } from "@coco/plugin-sdk/runtime";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";
import { required } from "./resource-fixture.js";

async function measure(count: number, width: number) {
  const data = mkdtempSync(join(tmpdir(), "coco-context-"));
  let step = 0,
    typeRef = "",
    schemaRef = "";
  const requests: string[] = [];
  const operationId = "example.legacy.list";
  let legacy = false;
  const metrics: { body: number; history: number; tools: number; result: number }[] = [];
  const transport: typeof fetch = async (_, init) => {
    const raw = String(init?.body);
    requests.push(raw);
    const { messages, tools } = JSON.parse(raw);
    const last = messages.at(-1);
    const content = last.role === "tool" ? last.content : "";
    metrics.push({
      body: Buffer.byteLength(raw),
      history: Buffer.byteLength(JSON.stringify(messages)),
      tools: Buffer.byteLength(JSON.stringify(tools)),
      result: Buffer.byteLength(content),
    });
    if (content && !legacy) {
      const result = JSON.parse(content);
      if (result.matches?.[0]?.typeRef) typeRef = result.matches[0].typeRef;
      if (result.schemaRef) schemaRef = result.schemaRef;
    }
    const name = legacy
      ? step === 0
        ? sanitizePluginToolName(operationId)
        : "cli_call"
      : "resource_read";
    const params = legacy
      ? [{}, { operationId, params: {} }][step++]
      : [
          { kind: "types", query: "事项" },
          { kind: "fields", typeRef, query: "日期" },
          { kind: "rows", schemaRef, fields: ["due"] },
        ][step++];
    const delta = params
      ? {
          tool_calls: [
            {
              index: 0,
              id: `call-${requests.length}`,
              type: "function",
              function: { name, arguments: JSON.stringify(params) },
            },
          ],
        }
      : { content: "done" };
    const chunk = { choices: [{ index: 0, delta, finish_reason: params ? "tool_calls" : "stop" }] };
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
  const runtime = await createCocoRuntime(
    loadAndStripEnv({ DATA_DIR: data, DEEPSEEK_API_KEY: "offline" }, {}),
  );
  try {
    const { bridge, pluginHost } = runtime.services;
    const model = required(bridge.listModels()[0]);
    await bridge.selectModel({
      sessionId: bridge.getSnapshot().sessionId,
      provider: model.provider,
      modelId: model.modelId,
      connectionId: model.connectionId,
    });
    const manifest = {
      name: "example.catalog",
      title: "Catalog",
      version: "1.0.0",
      description: "Example",
    };
    const entity = { key: "Item", identity: "stable", label: "事项" };
    pluginHost.activate(manifest, {
      ...manifest,
      declare(b) {
        b.resourceProvider?.({
          version: 1,
          key: "catalog",
          system: "example",
          modelFields: { Item: ["title", "due"] },
          source: () => ({ scope: "june", connectionRef: "demo", connectionRevision: 1 }),
          read: {
            operationId: "example.catalog.private",
            system: "example",
            declaredRiskLevel: "read",
            hasWrites: false,
            description: "PRIVATE_MARKER",
            inputSchema: z.custom<ResourceRead>(),
            preview: async () => ({ targetUris: [], affectedRows: 0, preimageHash: "", diffs: [] }),
            async execute(q): Promise<{ outcome: "confirmed"; data: ResourceReadResult }> {
              if (q.kind === "discover")
                return {
                  outcome: "confirmed",
                  data: {
                    complete: true,
                    entities: [
                      entity,
                      ...Array.from({ length: count - 1 }, (_, i) => ({
                        key: `Other${i}`,
                        identity: "one",
                        label: "PRIVATE_MARKER",
                      })),
                    ],
                  },
                };
              if (q.kind === "describe")
                return {
                  outcome: "confirmed",
                  data: {
                    complete: true,
                    schema: {
                      entity,
                      titleField: "title",
                      fields: {
                        title: {
                          field: { label: "Name", type: "text" },
                          shareable: true,
                          identity: "name",
                        },
                        due: {
                          field: { label: "日期 DATE_MARKER", type: "date" },
                          shareable: true,
                          identity: "due",
                        },
                        ...Object.fromEntries(
                          Array.from({ length: width - 2 }, (_, i) => [
                            `secret${i}`,
                            {
                              identity: `id${i}`,
                              field: { label: "PRIVATE_MARKER", type: "text" },
                            },
                          ]),
                        ),
                      },
                    },
                  },
                };
              return {
                outcome: "confirmed",
                data: {
                  hasMore: false,
                  rows: [
                    {
                      type: "Item",
                      id: "7",
                      scope: "june",
                      values: {
                        title: "One",
                        due: "2027-06-17",
                        secret: "PRIVATE_MARKER".repeat(2000),
                      },
                    },
                  ],
                },
              };
            },
          },
        });
      },
    });
    for (let i = 0; i < 5; i++) {
      step = 0;
      await bridge.send({ text: "事项日期", mode: "auto", capabilities: { genui: "none" } });
      await vi.waitFor(() => expect(bridge.getSnapshot().status).toBe("idle"), { timeout: 8000 });
      expect(requests.length).toBe((i + 1) * 4);
    }
    for (const [i, raw] of requests.entries()) {
      expect(raw).not.toContain("PRIVATE_MARKER");
      expect(raw.match(/DATE_MARKER/g)?.length ?? 0).toBe(i % 4 >= 2 ? 1 : 0);
      if (i % 4 === 3) expect(raw).toContain("2027-06-17");
    }
    const tools = JSON.parse(required(requests[0])).tools;
    expect(
      tools.filter((t: { function: { name: string } }) => t.function.name === "resource_read"),
    ).toHaveLength(1);
    const totals = Array.from({ length: 5 }, (_, i) =>
      metrics.slice(i * 4, i * 4 + 4).reduce((n, m) => n + m.body, 0),
    );
    console.info({
      count,
      width,
      first: metrics[0],
      results: metrics.slice(0, 4).map((m) => m.result),
      totals,
      history: metrics.map((m) => m.history),
    });
    // A display facet does not retroactively restrict a legacy operation.
    legacy = true;
    step = 0;
    const old = { ...manifest, name: "example.legacy" };
    pluginHost.activate(old, {
      ...old,
      declare(b) {
        b.resource?.({
          version: 1,
          key: "record",
          titleField: "title",
          label: "Record",
          fields: { title: { label: "Title", type: "text" } },
          queries: { list: { operationId, rowsKey: "items" } },
        });
        b.operation({
          operationId,
          description: "Legacy read",
          system: old.name,
          hasWrites: false,
          declaredRiskLevel: "read",
          inputSchema: z.strictObject({}),
          preview: async () => ({ targetUris: [], affectedRows: 0, preimageHash: "", diffs: [] }),
          execute: async () => ({
            outcome: "confirmed",
            data: { items: [{ title: "Example", extra: "LEGACY_MARKER" }] },
          }),
        });
      },
    });
    await bridge.send({ text: "Legacy read", mode: "auto", capabilities: { genui: "none" } });
    await vi.waitFor(() => expect(bridge.getSnapshot().status).toBe("idle"), { timeout: 8000 });
    expect(requests).toHaveLength(23);
    for (const req of requests.slice(-2)) {
      expect(JSON.parse(req).messages.at(-1).content).toContain("LEGACY_MARKER");
      expect(req).not.toContain("PRIVATE_MARKER");
    }
    return tools;
  } finally {
    spy.mockRestore();
    await runtime.stop();
    rmSync(data, { recursive: true, force: true });
  }
}
it("keeps provider requests independent of directory size and removes previous result bodies for five turns", async () => {
  expect(await measure(10, 20)).toEqual(await measure(1000, 100));
}, 30000);
