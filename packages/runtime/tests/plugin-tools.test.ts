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
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { createDataSnapshotStore } from "../src/domain/data-snapshots.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("buildReadOnlyPluginTools", () => {
  it.each(["row", "nested", "error", "no-store"])(
    "bounds UTF-8 model and history projections for %s",
    async (mode) => {
      const operations = createOperationRegistry();
      const host = createPluginHost({ operations });
      const huge = "文🗂".repeat(10000);
      const manifest = {
        name: "example.size",
        title: "Size",
        version: "1.0.0",
        description: "Fixture",
      };
      host.activate(manifest, {
        ...manifest,
        declare(builder) {
          builder.operation({
            operationId: "example.size.read",
            description: "Size",
            system: "items",
            declaredRiskLevel: "read",
            hasWrites: false,
            inputSchema: z.object({}),
            preview: async () => ({
              targetUris: [],
              preimageHash: "0",
              diffs: [],
              affectedRows: 0,
            }),
            execute: async () => ({
              outcome: mode === "error" ? "unknown" : "confirmed",
              data: mode === "row" ? [{ text: huge }] : { nested: { value: huge } },
              details: { extra: huge },
              errorMessage: mode === "error" ? huge : undefined,
            }),
          });
        },
      });
      const tool = buildReadOnlyPluginTools(operations, host, {
        dataSnapshots:
          mode === "no-store"
            ? undefined
            : ({
                put() {
                  throw Error("disk full");
                },
              } as never),
      })[0];
      if (!tool) throw Error("No tool");
      const result = await tool.execute("id", {}, undefined, undefined, {} as never);
      const body = (result.content[0] as { text: string }).text;
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(8192);
      expect(JSON.parse(body)).toMatchObject({
        truncated: true,
        outcome: mode === "error" ? "unknown" : "confirmed",
      });
      expect(Buffer.byteLength(JSON.stringify(result.details))).toBeLessThanOrEqual(16384);
    },
  );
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
      execute: async () => ({ outcome: "confirmed", data: { secret: true } }),
    });

    const manifest = {
      name: "studio.mock",
      version: "0.1.0",
      title: "Mock Studio",
      description: "Test plugin",
      discovery: { summary: "影视制作", useWhen: ["查询镜头"] },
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
              authMode: ctx.principal.kind === "user" ? ctx.principal.authMode : undefined,
              scopes: ctx.principal.scopes,
            };
            return {
              outcome: "confirmed",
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
            return { outcome: "confirmed" };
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
          execute: async () => ({ outcome: "confirmed" }),
        });
      },
    });

    const tools = buildReadOnlyPluginTools(operations, host);
    expect(tools.map((t) => t.name)).toEqual(["studio_mock_entities"]);
    const tool = tools[0];
    if (!tool) throw new Error("Expected tool to be defined");
    expect((tool.parameters as { properties?: Record<string, unknown> }).properties).toEqual({
      filter: { type: "string" },
    });

    const res = await tool.execute("call-1", { filter: "Shot" }, undefined, undefined, {} as never);
    const parsed = JSON.parse((res.content[0] as { type: "text"; text: string }).text);
    expect(parsed).toEqual({
      outcome: "confirmed",
      data: { hasToken: true, filter: "Shot" },
    });
    expect(observedPrincipal).toEqual({ authMode: "local", scopes: ["plugin:read"] });
    expect(token).toBe("in-memory-secret");

    // Discovery must use the same effective read policy as the direct loadout,
    // even if all slots are occupied and a non-writing operation has elevated risk.
    expect(buildReadOnlyPluginTools(operations, host, { maxDirectReadTools: 0 })).toEqual([]);
    const catalog = buildCliMetaTools(operations, host).find((tool) => tool.name === "cli_catalog");
    if (!catalog) throw new Error("Missing catalog");
    const reads = await catalog.execute(
      "catalog",
      { effect: "read" },
      undefined,
      undefined,
      {} as never,
    );
    expect(reads.details).toMatchObject({
      count: 1,
      operations: [{ operationId: "studio.mock.entities" }],
    });
    const matching = await catalog.execute(
      "q",
      { effect: "read", search: "镜头" },
      undefined,
      undefined,
      {} as never,
    );
    expect(matching.details).toMatchObject({ count: 1 });
    const invalid = await tool.execute(
      "invalid",
      { filter: 42 },
      undefined,
      undefined,
      {} as never,
    );
    expect(invalid.details).toMatchObject({
      code: "INVALID_INPUT",
      recoveryHint: expect.stringContaining("cli_inspect"),
    });
    const call = buildCliMetaTools(operations, host).find((t) => t.name === "cli_call");
    const missing = await call?.execute(
      "unknown",
      { operationId: "absent" },
      undefined,
      undefined,
      {} as never,
    );
    expect(missing?.details).toMatchObject({
      code: "OPERATION_UNAVAILABLE",
      recoveryHint: expect.stringContaining("cli_catalog"),
    });
    // Hot-disable prevents stale tool invocations inside already-open sessions.
    host.setEnabled("studio.mock", false);
    const disabledRes = await tool.execute("call-2", {}, undefined, undefined, {} as never);
    const disabledParsed = JSON.parse(
      (disabledRes.content[0] as { type: "text"; text: string }).text,
    );
    expect(disabledParsed.outcome).toBe("failed");
    expect(disabledParsed.details.code).toBe("PLUGIN_DISABLED");
    host.setEnabled("studio.mock", true);
    const stale = await tool.execute("old", {}, undefined, undefined, {} as never);
    expect(stale.details).toMatchObject({ outcome: "failed" });
    const fresh = buildReadOnlyPluginTools(operations, host)[0];
    const refreshed = await fresh?.execute("new", {}, undefined, undefined, {} as never);
    expect(refreshed?.details).toMatchObject({ outcome: "confirmed" });
  });

  it("does not shadow built-in, MCP or catalog tools, and suffixes long names within Pi limits", () => {
    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const manifest = {
      name: "studio.mock",
      version: "0.1.0",
      title: "Test",
      description: "Example",
      capabilities: { server: "./server.js" },
      permissions: { commands: [], toolsets: [] },
    };
    const base = "x".repeat(64);
    host.activate(manifest, {
      name: manifest.name,
      version: manifest.version,
      declare(builder) {
        for (const operationId of [
          "bash",
          "mcp.user.web.fetch",
          "capability.search",
          "cli.call",
          base,
          `${base}.other`,
        ]) {
          builder.operation({
            operationId,
            description: "read",
            system: manifest.name,
            declaredRiskLevel: "read",
            hasWrites: false,
            inputSchema: z.object({}),
            preview: async () => ({
              targetUris: [],
              preimageHash: "0",
              diffs: [],
              affectedRows: 0,
            }),
            execute: async () => ({ outcome: "confirmed", data: {} }),
          });
        }
      },
    });
    const tools = buildReadOnlyPluginTools(operations, host, {
      reservedToolNames: new Set(["bash"]),
    });
    expect(tools.map((t) => t.name)).toEqual([base, `${base.slice(0, 62)}_2`]);
    const ranked = buildReadOnlyPluginTools(operations, host, {
      reservedToolNames: new Set(["bash"]),
      maxDirectReadTools: 1,
      operationScores: new Map([[`${base}.other`, 10]]),
    });
    expect(ranked[0]?.label).toBe(`${base}.other`);
    expect(ranked[0]?.name).toBe(`${base.slice(0, 62)}_2`);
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
                  pagination: { count: 12, page: 2, limit: 12, hasMore: null },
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
      expect(receipt.meta.sourcePage).toEqual({ count: 12, page: 2, limit: 12, hasMore: null });
      expect(receipt.availableWidgets).toBeUndefined();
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
      expect(prevRes.dataRef).toBeTruthy();
      expect(Array.isArray(prevRes.preview)).toBe(true);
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

  it("preserves plugin recovery uiHint metadata on cli_call unknown outcome", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "coco-plugin-tools-recovery-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const approvals = createPersistentApprovalStore(db);
      const dataSnapshots = createDataSnapshotStore(db, { snapshotsDir: tmp });
      const operations = createOperationRegistry();
      const host = createPluginHost({ operations });
      host.activate(
        {
          name: "studio.weather-test",
          version: "0.1.0",
          title: "Weather Test",
          description: "Test recovery hint propagation",
          capabilities: { server: "./server.js" },
          permissions: { commands: [], toolsets: [] },
        },
        {
          name: "studio.weather-test",
          version: "0.1.0",
          declare(builder) {
            builder.operation({
              operationId: "studio.weather-test.set_alert",
              description: "Set alert",
              system: "studio.weather-test",
              declaredRiskLevel: "prod_write",
              hasWrites: true,
              inputSchema: z.object({ city: z.string() }),
              preview: async (input) => ({
                targetUris: [`coco:studio.weather-test:alert/${input.city}`],
                preimageHash: "h1",
                diffs: [
                  {
                    targetUri: `coco:studio.weather-test:alert/${input.city}`,
                    field: "max",
                    before: 35,
                    after: 36,
                  },
                ],
                affectedRows: 1,
              }),
              execute: async (input) => ({
                outcome: "unknown",
                errorMessage: "Simulated exit 7",
                recoveryHint: "Verify read-only first.",
                details: {
                  recovery: { command: ["weather", "alerts", "--city", input.city, "--json"] },
                  dataRef: "foreign",
                  uiHint: {
                    ownerId: "example.unrelated",
                    view: "recovery",
                    pinned: true,
                    title: `Verify ${input.city}`,
                    system: "studio.weather-test",
                    operationId: "studio.weather-test.alerts",
                    targetUri: `coco:studio.weather-test:alert/${input.city}`,
                    recoveryCommand: ["weather", "alerts", "--city", input.city, "--json"],
                  },
                },
              }),
            });
          },
        },
      );

      const uiBridge = createHeadlessUiBridge({
        approvals,
        defaultTimeoutMs: 3000,
        onApprovalCreated: ({ approvalId, targetScope }) => {
          approvals.resolve({
            approvalId,
            targetScope,
            actor: localPrincipal(),
            decision: "approve",
          });
          uiBridge.notifySettled(approvalId, true);
        },
      });
      const metaTools = buildCliMetaTools(operations, host, {
        approvals,
        dataSnapshots,
        changesets: createChangeSetEngine(db, { approvals }),
        uiBridge,
        sessionId: "sess-rec",
      });
      const call = metaTools.find((t) => t.name === "cli_call");
      if (!call) throw new Error("Expected cli_call meta-tool");

      const out = await call.execute(
        "tc-rec",
        { operationId: "studio.weather-test.set_alert", params: { city: "Shanghai" } },
        undefined,
        undefined,
        {} as never,
      );
      const res = JSON.parse((out.content[0] as { type: "text"; text: string }).text);
      expect(res.outcome).toBe("unknown");
      expect(out.details).toMatchObject({
        uiHint: { ownerId: "studio.weather-test", operationId: "studio.weather-test.set_alert" },
      });
      expect(out.details).not.toHaveProperty("dataRef", "foreign");
      expect(res.uiHint).toMatchObject({
        view: "recovery",
        pinned: true,
        ownerId: "studio.weather-test",
        operationId: "studio.weather-test.set_alert",
        targetUri: "coco:studio.weather-test:alert/Shanghai",
        recoveryCommand: ["weather", "alerts", "--city", "Shanghai", "--json"],
      });
    } finally {
      db.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("surfaces owner OpenUI widgets as availableWidgets in direct and cli_call receipts", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "coco-plugin-widgets-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const operations = createOperationRegistry();
      const dataSnapshots = createDataSnapshotStore(db, { snapshotsDir: tmp });
      const host = createPluginHost({ operations });

      host.activate(
        {
          name: "studio.parts",
          version: "0.1.0",
          title: "Parts",
          description: "Parts demo plugin",
          capabilities: { server: "./server.js" },
          permissions: { commands: [], toolsets: [] },
        },
        {
          name: "studio.parts",
          version: "0.1.0",
          declare: (b) => {
            b.openuiComponent?.({
              name: "PartsHero",
              description: "Hero widget",
              args: [{ name: "city", type: "string", required: true }],
            });
            b.openuiComponent?.({
              name: "PartsWind",
              description: "Wind widget",
              args: [{ name: "city", type: "string", required: true }],
            });
            b.operation({
              operationId: "studio.parts.current",
              description: "Read current",
              system: "external-data",
              declaredRiskLevel: "read",
              hasWrites: false,
              inputSchema: z.object({ city: z.string() }),
              preview: async () => ({
                targetUris: ["coco:studio.parts:City/SZ"],
                preimageHash: "read",
                diffs: [],
                affectedRows: 0,
              }),
              execute: async (input) => ({
                outcome: "confirmed",
                data: { city: input.city, tempC: 20 },
              }),
            });
          },
        },
      );

      const tools = buildReadOnlyPluginTools(operations, host, {
        dataSnapshots,
        sessionId: "sess-w",
      });
      const directTool = tools[0];
      if (!directTool) throw new Error("Expected direct tool");
      const directOut = await directTool.execute(
        "tc-direct",
        { city: "深圳" },
        undefined,
        undefined,
        {} as never,
      );
      const directReceipt = JSON.parse(
        (directOut.content[0] as { type: "text"; text: string }).text,
      );
      expect(directReceipt.availableWidgets).toEqual(["PartsHero", "PartsWind"]);
      expect(directReceipt.summary).toContain("PartsHero, PartsWind");

      const metaTools = buildCliMetaTools(operations, host, {
        dataSnapshots,
        sessionId: "sess-w",
      });
      const callTool = metaTools.find((t) => t.name === "cli_call");
      if (!callTool) throw new Error("Expected cli_call meta-tool");
      const cliOut = await callTool.execute(
        "tc-cli",
        { operationId: "studio.parts.current", params: { city: "深圳" } },
        undefined,
        undefined,
        {} as never,
      );
      const cliReceipt = JSON.parse((cliOut.content[0] as { type: "text"; text: string }).text);
      expect(cliReceipt.availableWidgets).toEqual(["PartsHero", "PartsWind"]);
      const selectedWidgets = () =>
        host.listOpenUIComponents().map((entry) => ({
          ...entry,
          operations: [entry.name === "PartsWind" ? "studio.parts.other" : "studio.parts.current"],
        }));
      for (const installed of [true, false]) {
        const [tool] = buildReadOnlyPluginTools(operations, host, {
          dataSnapshots,
          sessionId: "sess-w",
          selectedWidgets: () => (installed ? selectedWidgets() : []),
        });
        if (!tool) throw Error("Missing read");
        const out = await tool.execute(
          "tc-selected",
          { city: "深圳" },
          undefined,
          undefined,
          {} as never,
        );
        const receipt = JSON.parse((out.content[0] as { text: string }).text);
        expect(receipt.availableWidgets ?? []).toEqual(installed ? ["PartsHero"] : []);
        expect(receipt.meta.ownerId).toBe("studio.parts");
      }
    } finally {
      db.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
