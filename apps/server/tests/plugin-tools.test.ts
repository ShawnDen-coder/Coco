import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildCliMetaTools,
  buildReadOnlyPluginTools,
  sanitizePluginToolName,
} from "../src/bridge/plugin-tools.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { createDataSnapshotStore } from "../src/domain/data-snapshots.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("buildReadOnlyPluginTools", () => {
  it("sanitizes dotted operation IDs into valid tool names", () => {
    expect(sanitizePluginToolName("studio.shotgrid.entities")).toBe("studio_shotgrid_entities");
    expect(sanitizePluginToolName("acme.demo/list-items")).toBe("acme_demo_list-items");
  });

  it("exposes only activated read operations, propagates parameterSchema, and blocks hot-disabled calls", async () => {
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
    let observedPrincipal: { authMode?: string; scopes?: string[] } | undefined;
    host.activate(manifest, {
      name: "studio.mock",
      version: "0.1.0",
      declare(builder) {
        builder.operation({
          operationId: "studio.mock.entities",
          description: "List entities",
          system: "studio.mock",
          declaredRiskLevel: "read",
          hasWrites: false,
          parameterSchema: {
            type: "object",
            properties: { filter: { type: "string" } },
          },
          inputSchema: z.object({ filter: z.string().optional() }),
          preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
          execute: async (input, ctx) => {
            observedPrincipal = {
              authMode: ctx.principal.authMode,
              scopes: ctx.principal.scopes,
            };
            return {
              outcome: "applied",
              data: { hasToken: Boolean(token), filter: input.filter ?? null },
            };
          },
        });
        builder.operation({
          operationId: "studio.mock.connect",
          description: "Connect with secret",
          system: "studio.mock",
          declaredRiskLevel: "draft_write",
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
          declaredRiskLevel: "prod_write",
          hasWrites: true,
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "0", diffs: [], affectedRows: 0 }),
          execute: async () => ({ outcome: "applied" }),
        });
      },
    });

    const tools = buildReadOnlyPluginTools(operations, host, { authMode: "team" });
    expect(tools.map((t) => t.name)).toEqual(["studio_mock_entities"]);
    const tool = tools[0];
    if (!tool) throw new Error("Expected tool to be defined");
    expect((tool.parameters as { properties?: Record<string, unknown> }).properties).toEqual({
      filter: { type: "string" },
    });

    const res = await tool.execute("call-1", { filter: "Shot" }, undefined, undefined, {} as never);
    const parsed = JSON.parse((res.content[0] as { type: "text"; text: string }).text);
    expect(parsed).toEqual({
      outcome: "applied",
      data: { hasToken: true, filter: "Shot" },
    });
    expect(observedPrincipal).toEqual({ authMode: "team", scopes: ["plugin:read"] });
    expect(token).toBe("in-memory-secret");

    // Hot-disable prevents stale tool invocations inside already-open sessions.
    host.setEnabled("studio.mock", false);
    const disabledRes = await tool.execute("call-2", {}, undefined, undefined, {} as never);
    const disabledParsed = JSON.parse(
      (disabledRes.content[0] as { type: "text"; text: string }).text,
    );
    expect(disabledParsed.outcome).toBe("failed");
    expect(disabledParsed.details.code).toBe("PLUGIN_DISABLED");
  });

  it("wraps read outputs in compact dataRef receipts with uiHint and exposes progressive meta-tools", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "coco-plugin-tools-test-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const dataSnapshots = createDataSnapshotStore(db, { snapshotsDir: tmp });
      const audit = createAuditLogger(db);
      const operations = createOperationRegistry();
      const host = createPluginHost({ operations });

      host.activate(
        {
          name: "studio.demo",
          version: "1.0.0",
          title: "Demo Studio",
          description: "Demo CLI plugin",
          capabilities: { server: "./server.js" },
          permissions: { commands: [], toolsets: [] },
        },
        {
          name: "studio.demo",
          version: "1.0.0",
          declare(builder) {
            builder.operation({
              operationId: "studio.demo.find",
              description: "Find tasks",
              system: "studio.demo",
              declaredRiskLevel: "read",
              hasWrites: false,
              parameterSchema: { type: "object", properties: { limit: { type: "number" } } },
              inputSchema: z.object({ limit: z.number().optional() }),
              preview: async () => ({
                targetUris: ["coco:studio.demo:Task/all"],
                preimageHash: "read",
                diffs: [],
                affectedRows: 0,
              }),
              execute: async () => ({
                outcome: "confirmed",
                data: {
                  records: Array.from({ length: 12 }, (_, i) => ({
                    type: "Task",
                    id: i + 1,
                    content: `Task ${i + 1}`,
                    sg_status_list: i % 2 === 0 ? "ip" : "rdy",
                  })),
                },
              }),
            });
            builder.operation({
              operationId: "studio.demo.update",
              description: "Update task",
              system: "studio.demo",
              declaredRiskLevel: "prod_write",
              hasWrites: true,
              inputSchema: z.object({ id: z.number() }),
              preview: async (input) => ({
                targetUris: [`coco:studio.demo:Task/${input.id}`],
                preimageHash: "pre-hash-1",
                diffs: [
                  {
                    targetUri: `coco:studio.demo:Task/${input.id}`,
                    field: "sg_status_list",
                    before: "rdy",
                    after: "ip",
                  },
                ],
                affectedRows: 1,
              }),
              execute: async () => ({ outcome: "confirmed" }),
            });
          },
        },
      );

      const tools = buildReadOnlyPluginTools(operations, host, {
        dataSnapshots,
        audit,
        sessionId: "sess-1",
      });
      const findTool = tools[0];
      if (!findTool) throw new Error("Expected find tool");
      const findRes = await findTool.execute(
        "tc-find",
        { limit: 12 },
        undefined,
        undefined,
        {} as never,
      );
      const receipt = JSON.parse((findRes.content[0] as { type: "text"; text: string }).text);
      expect(receipt.ok).toBe(true);
      expect(receipt.dataRef).toMatch(/^ref_/);
      expect(receipt.uiHint).toMatchObject({
        view: "table",
        pinned: true,
        statusField: "sg_status_list",
      });
      expect(receipt.meta.rowCount).toBe(12);
      const page = dataSnapshots.readPage(receipt.dataRef, { offset: 0, limit: 5 });
      expect(page.totalRows).toBe(12);
      expect(page.hasMore).toBe(true);

      const metaTools = buildCliMetaTools(operations, host, {
        dataSnapshots,
        audit,
        sessionId: "sess-1",
      });
      const catalog = metaTools.find((t) => t.name === "cli_catalog");
      const inspect = metaTools.find((t) => t.name === "cli_inspect");
      const preview = metaTools.find((t) => t.name === "cli_preview");
      const call = metaTools.find((t) => t.name === "cli_call");
      if (!catalog || !inspect || !preview || !call) {
        throw new Error("Expected all 4 cli meta-tools");
      }

      const catOut = await catalog.execute(
        "tc-c",
        { effect: "write" },
        undefined,
        undefined,
        {} as never,
      );
      const catRes = JSON.parse((catOut.content[0] as { type: "text"; text: string }).text);
      expect(catRes.operations.map((o: { operationId: string }) => o.operationId)).toEqual([
        "studio.demo.update",
      ]);

      const insOut = await inspect.execute(
        "tc-i",
        { operationId: "studio.demo.find" },
        undefined,
        undefined,
        {} as never,
      );
      const insRes = JSON.parse((insOut.content[0] as { type: "text"; text: string }).text);
      expect(insRes.ok).toBe(true);
      expect(insRes.operation.parameterSchema.properties.limit).toEqual({ type: "number" });

      const prevOut = await preview.execute(
        "tc-p",
        { operationId: "studio.demo.update", params: { id: 7 } },
        undefined,
        undefined,
        {} as never,
      );
      const prevRes = JSON.parse((prevOut.content[0] as { type: "text"; text: string }).text);
      expect(prevRes.uiHint).toMatchObject({
        view: "diff",
        pinned: true,
        preimageHash: "pre-hash-1",
      });

      // Write via cli_call fails closed when approval store is absent.
      const callOut = await call.execute(
        "tc-w",
        { operationId: "studio.demo.update", params: { id: 7 } },
        undefined,
        undefined,
        {} as never,
      );
      const blockedWrite = JSON.parse((callOut.content[0] as { type: "text"; text: string }).text);
      expect(blockedWrite.ok).toBe(false);
      expect(blockedWrite.outcome).toBe("rejected");

      expect(audit.listRecent(10).some((row) => row.dataRef === receipt.dataRef)).toBe(true);
    } finally {
      db.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
