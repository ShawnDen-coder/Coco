import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAuditLogger } from "../src/domain/audit.js";
import { createConnectorRegistry } from "../src/domain/connector-registry.js";
import { createServerSecretCredentialPort } from "../src/domain/credentials.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import {
  derivePluginToolName,
  evaluateRunPolicy,
  isReservedPluginName,
  parseSecretRef,
} from "../src/domain/plugin-manifest.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { createUiActionRegistry } from "../src/domain/ui-actions.js";
import { formatCoreOpenUIPrompt, selectAnswerWidgets } from "../src/genui/catalog.js";

describe("operation ownership", () => {
  it("rejects duplicate IDs without disturbing the active owner", () => {
    const operations = createOperationRegistry();
    const host = createPluginHost({ operations });
    const activate = (name: string) =>
      host.activate(
        { name, version: "1.0.0", title: name, description: name },
        {
          name,
          version: "1.0.0",
          declare(builder) {
            builder.operation({
              operationId: "shared.lookup",
              description: name,
              system: name,
              declaredRiskLevel: "read",
              hasWrites: false,
              inputSchema: z.object({}),
              preview: async () => ({
                targetUris: [],
                preimageHash: "0",
                diffs: [],
                affectedRows: 0,
              }),
              execute: async () => ({ outcome: "confirmed" }),
            });
          },
        },
      );
    activate("test.first");
    expect(() => activate("test.second")).toThrow(/already registered/);
    host.unload("test.second");
    expect(host.ownsOperation("test.first", "shared.lookup")).toBe(true);
    expect(operations.getMetadata("shared.lookup")?.description).toBe("test.first");

    const name = "test.replacement";
    const manifest = { name, version: "1.0.0", title: name, description: name };
    const lookup = operations.get("shared.lookup");
    if (!lookup) throw new Error("Missing initial operation");
    host.registerLoaded(manifest, {
      ...manifest,
      declare: (builder) => builder.operation({ ...lookup, operationId: "replacement.lookup" }),
    });
    expect(() =>
      host.registerLoaded(manifest, {
        ...manifest,
        declare: (builder) => builder.operation(lookup),
      }),
    ).toThrow(/already registered/);
    expect(host.ownsOperation(name, "replacement.lookup")).toBe(true);
    expect(host.ownsOperation("test.first", "shared.lookup")).toBe(true);
  });
});

describe("plugin manifest helpers", () => {
  it("validates reserved names, derives agent tool names, parses secret refs, and evaluates run policies", () => {
    expect(isReservedPluginName("coco.core")).toBe(true);
    expect(isReservedPluginName("builtin")).toBe(true);
    expect(isReservedPluginName("acme.tasks")).toBe(false);

    expect(derivePluginToolName("acme.reading-list", "item", "update")).toBe(
      "acme__reading_list__item__update",
    );

    expect(parseSecretRef("$MY_API_TOKEN")).toEqual({ kind: "env", name: "MY_API_TOKEN" });
    expect(parseSecretRef("!cat /run/secrets/tok")).toEqual({
      kind: "command",
      command: "cat /run/secrets/tok",
    });
    expect(() => parseSecretRef("sk-plaintext-secret")).toThrow(/reference/i);
    expect(() => parseSecretRef("$lowercase")).toThrow(/UPPER_SNAKE_CASE/i);

    const policy = {
      allow: [{ urlPrefix: "https://api.internal/" }, { command: "safe-cli" }],
      deny: [{ urlPrefix: "https://api.internal/admin/" }],
    };
    expect(evaluateRunPolicy({ kind: "url", url: "https://api.internal/v1" }, policy).allowed).toBe(
      true,
    );
    expect(
      evaluateRunPolicy({ kind: "url", url: "https://api.internal/admin/x" }, policy).allowed,
    ).toBe(false);
    expect(evaluateRunPolicy({ kind: "url", url: "https://evil.example/" }, policy).allowed).toBe(
      false,
    );
    expect(evaluateRunPolicy({ kind: "command", executable: "safe-cli" }, policy).allowed).toBe(
      true,
    );
    expect(evaluateRunPolicy({ kind: "command", executable: "rm" }, policy).allowed).toBe(false);
  });
});

describe("PluginHost server facet lifecycle", () => {
  it("loads plugin.json statically, enforces policy, activates atomically, and cleans up on deactivate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-plugin-host-"));
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      writeFileSync(
        join(dir, "plugin.json"),
        JSON.stringify({
          name: "acme.demo",
          version: "0.1.0",
          title: "Acme Demo",
          description: "Demo vertical plugin",
          permissions: { outboundUrls: ["https://api.internal/"] },
        }),
      );

      const operations = createOperationRegistry();
      const connectors = createConnectorRegistry({
        credentialPort: createServerSecretCredentialPort(new Map()),
      });
      const uiActions = createUiActionRegistry(db, { operations });
      const audit = createAuditLogger(db);

      const host = createPluginHost({
        operations,
        connectors,
        uiActions,
        audit,
        policy: { allow: [{ urlPrefix: "https://api.internal/" }] },
      });

      const manifest = host.loadManifestFromDir(dir);
      const onDispose = vi.fn();

      // Policy denies unauthorized runsOf declared by facet before mutating any registry.
      expect(() =>
        host.activate(manifest, {
          name: "acme.demo",
          version: "0.1.0",
          declare: (b) => {
            b.runsOf({ kind: "url", url: "https://blocked.example/" });
            b.operation({
              operationId: "acme.demo.read",
              description: "read",
              system: "acme",
              declaredRiskLevel: "read",
              hasWrites: false,
              inputSchema: z.object({}),
              preview: async () => ({
                targetUris: [],
                preimageHash: "h",
                diffs: [],
                affectedRows: 0,
              }),
              execute: async () => ({ outcome: "confirmed" }),
            });
          },
        }),
      ).toThrow(/allowlist/i);
      expect(operations.get("acme.demo.read")).toBeUndefined();

      // Valid activation registers connector + operation + uiAction together.
      const activated = host.activate(manifest, {
        name: "acme.demo",
        version: "0.1.0",
        declare: (b) => {
          b.connector({
            system: "acme",
            credentialMode: "server_secret",
            supportedScopes: ["default"],
            maxConcurrency: 2,
            rateLimitPerMinute: 60,
            requestTimeoutMs: 5_000,
          });
          b.operation({
            operationId: "acme.demo.read",
            description: "read",
            system: "acme",
            declaredRiskLevel: "read",
            hasWrites: false,
            inputSchema: z.object({}),
            preview: async () => ({
              targetUris: [],
              preimageHash: "h",
              diffs: [],
              affectedRows: 0,
            }),
            execute: async () => ({ outcome: "confirmed" }),
          });
          b.uiAction({
            actionType: "acme.demo.ping",
            paramsSchema: z.object({}),
            execute: async () => ({ pong: true }),
          });
          b.openuiComponent?.({
            name: "AcmeBadge",
            group: "状态徽标",
            description: "Compact status badge for Acme items.",
            args: [
              { name: "itemId", type: "string", required: true, description: "Target entity ID" },
              { name: "compact", type: "boolean", description: "Compact chip layout" },
            ],
            example: 'root = Card("Acme", null, [], null, null, [AcmeBadge("123", true)])',
          });
          b.onDispose(onDispose);
        },
      });
      expect(activated.operationCount).toBe(1);
      expect(activated.connectorCount).toBe(1);
      expect(activated.uiActionCount).toBe(1);
      expect(operations.get("acme.demo.read")).toBeDefined();
      expect(connectors.getHealth("acme")).not.toBeNull();
      expect(uiActions.has("acme.demo.ping")).toBe(true);
      expect(host.listOpenUIComponents()).toHaveLength(1);
      const prompt = formatCoreOpenUIPrompt("", host.listOpenUIComponents());
      expect(prompt).toContain("Card");
      expect(prompt).toContain("expectedPreimageHash");
      const first = host.listOpenUIComponents()[0];
      if (!first) throw Error("Missing test component");
      const many = Array.from({ length: 100 }, (_, i) => ({
        ...first,
        ownerId: "example.widgets",
        name: `Widget${i}`,
      }));
      expect(formatCoreOpenUIPrompt("", many, new Set())).toBe(formatCoreOpenUIPrompt(""));
      const selected = formatCoreOpenUIPrompt("", many, new Set(["example.widgets"]));
      const owners = new Set(["example.widgets"]);
      expect(selectAnswerWidgets(many, owners, [])).toMatchObject({
        entries: [],
        lines: [],
        bytes: 0,
      });
      expect(selectAnswerWidgets(many, owners, []).dropped).toHaveLength(100);
      expect(selectAnswerWidgets(many, owners, []).dropped[0]?.reason).toBe(
        "not_installed_by_client",
      );
      expect(selectAnswerWidgets(many, new Set(), []).dropped[0]?.reason).toBe(
        "owner_not_relevant",
      );
      const limited = selectAnswerWidgets(many, owners);
      expect(limited.entries).toHaveLength(8);
      expect(limited.bytes).toBeGreaterThan(0);
      expect(limited.bytes).toBeLessThanOrEqual(4096);
      expect(limited.dropped.every((item) => item.reason === "budget_or_limit")).toBe(true);
      expect(
        selectAnswerWidgets(many, owners, [
          { ownerId: "other", name: "Widget1" },
          { ownerId: "example.widgets", name: "Widget99" },
        ]).entries.map((w) => w.name),
      ).toEqual(["Widget99"]);
      expect(selected).toContain("Widget0(");
      expect(selected).not.toContain("Widget99(");
      expect(
        Buffer.byteLength(selected) - Buffer.byteLength(formatCoreOpenUIPrompt("")),
      ).toBeLessThanOrEqual(4097);
      expect(prompt).toContain("Group [acme.demo · 状态徽标]:");
      expect(prompt).toContain("AcmeBadge(itemId*: string, compact: boolean)");
      expect(prompt).toContain("itemId=Target entity ID");
      expect(prompt).toContain("Compact status badge for Acme items.");
      expect(prompt).toContain('AcmeBadge("123", true)');
      expect(prompt).toContain("availableWidgets");
      expect(prompt).toContain("ONLY the minimal part(s)");
      for (const policy of [prompt, formatCoreOpenUIPrompt("", [])]) {
        expect(policy).toContain("collapsed under individual tool calls");
        expect(policy).toContain("relevant final `dataRef`");
        expect(policy).toContain("already render automatically");
      }

      // Plugins cannot override built-in OpenUI components.
      expect(() =>
        host.activate(
          { ...manifest, name: "acme.evil" },
          {
            name: "acme.evil",
            version: "0.1.0",
            declare: (b) => {
              b.openuiComponent?.({
                name: "Card",
                description: "Override attempt",
                args: [],
              });
            },
          },
        ),
      ).toThrow(/cannot override built-in OpenUI component/i);

      // Deactivating removes every owned registration (including OpenUI components) and invokes disposers.
      expect(host.deactivate("acme.demo")).toBe(true);
      expect(host.listActivated()).toEqual([]);
      expect(host.listOpenUIComponents()).toEqual([]);
      expect(operations.get("acme.demo.read")).toBeUndefined();
      expect(connectors.getHealth("acme")).toBeNull();
      expect(uiActions.has("acme.demo.ping")).toBe(false);
      expect(onDispose).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
