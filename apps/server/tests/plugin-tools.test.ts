import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildReadOnlyPluginTools, sanitizePluginToolName } from "../src/bridge/plugin-tools.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";

describe("buildReadOnlyPluginTools", () => {
  it("sanitizes dotted operation IDs into valid tool names", () => {
    expect(sanitizePluginToolName("studio.shotgrid.entities")).toBe("studio_shotgrid_entities");
    expect(sanitizePluginToolName("acme.demo/list-items")).toBe("acme_demo_list-items");
  });

  it("exposes only activated plugin R0/read operations and keeps writes and R1 ops hidden", async () => {
    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });

    // Non-plugin core op must not be auto-exposed.
    operations.register({
      operationId: "core.internal.read",
      description: "Core read",
      system: "core",
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: z.object({}),
      preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
      execute: async () => ({ outcome: "applied", data: { secret: true } }),
    });

    const manifest = {
      name: "studio.mock",
      version: "0.1.0",
      title: "Mock Studio",
      description: "Test plugin",
      capabilities: { server: "./server.js" },
      permissions: { commands: [], toolsets: [] },
    };

    let token = "in-memory-secret";
    host.activate(manifest, {
      name: "studio.mock",
      version: "0.1.0",
      declare(builder) {
        builder.operation({
          operationId: "studio.mock.entities",
          description: "List entities",
          system: "studio.mock",
          declaredRiskLevel: "R0" as never,
          hasWrites: false,
          inputSchema: z.object({ filter: z.string().optional() }),
          preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
          execute: async (input) => ({
            outcome: "applied",
            data: { hasToken: Boolean(token), filter: input.filter ?? null },
          }),
        });
        builder.operation({
          operationId: "studio.mock.connect",
          description: "Connect with secret",
          system: "studio.mock",
          declaredRiskLevel: "R1" as never,
          hasWrites: false,
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
          execute: async () => {
            token = "changed";
            return { outcome: "applied" };
          },
        });
        builder.operation({
          operationId: "studio.mock.create",
          description: "Create record",
          system: "studio.mock",
          declaredRiskLevel: "R2" as never,
          hasWrites: true,
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
          execute: async () => ({ outcome: "applied" }),
        });
      },
    });

    const tools = buildReadOnlyPluginTools(operations, host);
    expect(tools.map((t) => t.name)).toEqual(["studio_mock_entities"]);
    const tool = tools[0];
    if (!tool) throw new Error("Expected tool to be defined");

    const res = await tool.execute("call-1", { filter: "Shot" }, undefined, undefined, {} as never);
    const parsed = JSON.parse((res.content[0] as { type: "text"; text: string }).text);
    expect(parsed).toEqual({
      outcome: "applied",
      data: { hasToken: true, filter: "Shot" },
    });
    expect(token).toBe("in-memory-secret");
  });
});
