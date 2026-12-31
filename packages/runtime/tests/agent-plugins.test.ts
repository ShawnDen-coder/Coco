import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_SCHEMA_URL,
  COCO_EXTENSION_NAMESPACE,
  normalizePluginManifest,
} from "@coco/plugin-sdk";
import { checkPluginDirectory } from "@coco/plugin-sdk/node";
import { describe, expect, it } from "vitest";
import { createApprovalController } from "../src/approval.js";
import { createUserMcpHooksConfigStore } from "../src/domain/mcp-config-store.js";
import { classifyMcpToolRisk, substitutePluginVars } from "../src/domain/mcp-host.js";
import { evaluateMcpToolApproval, resolveMcpApprovalMode } from "../src/domain/mcp-policy.js";
import { loadHooksConfigFromDir, runHookHandler } from "../src/domain/plugin-hooks.js";
import {
  HooksConfigSchema,
  McpConfigSchema,
  parsePluginManifest,
} from "../src/domain/plugin-manifest.js";
import { openDomainDb } from "../src/domain/storage/db.js";

function withTempDir(fn: (dir: string) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "coco-agent-plugins-"));
  const finish = () => rmSync(dir, { recursive: true, force: true });
  try {
    const result = fn(dir);
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).finally(finish);
    }
    finish();
  } catch (err) {
    finish();
    throw err;
  }
}

describe("Agent Plugins 1.1.0 manifest dual-format", () => {
  it("keeps bounded discovery data in both formats and rejects priority or instruction fields", () =>
    withTempDir((dir) => {
      const discovery = {
        summary: "项目档案",
        useWhen: ["查找镜头"],
        covers: ["检索"],
        limitations: ["不支持写入"],
      };
      for (const format of ["legacy", "portable"]) {
        const raw = (value: unknown) =>
          format === "legacy"
            ? {
                name: "demo.archive",
                version: "1.0.0",
                title: "Archive",
                description: "Archive",
                discovery: value,
              }
            : {
                $schema: AGENT_PLUGIN_SCHEMA_URL,
                name: "demo.archive",
                extensions: { [COCO_EXTENSION_NAMESPACE]: { discovery: value } },
              };
        expect(parsePluginManifest(raw(discovery)).discovery).toEqual(discovery);
        expect(normalizePluginManifest(raw(discovery))?.discovery).toEqual(discovery);
        for (const invalid of [
          null,
          {},
          { ...discovery, priority: 999 },
          { ...discovery, useWhen: ["a\nb"] },
          { summary: "a".repeat(161) },
          { summary: "x\u202ey" },
          { summary: "a", covers: Array(9).fill("a") },
        ]) {
          expect(() => parsePluginManifest(raw(invalid))).toThrow();
          writeFileSync(join(dir, "plugin.json"), JSON.stringify(raw(invalid)));
          expect(checkPluginDirectory(dir).join(" ")).toContain("discovery");
        }
      }
    }));

  it("normalizes Agent Plugins 1.1.0 manifest with Coco GenUI extension namespace", () => {
    const raw = {
      $schema: AGENT_PLUGIN_SCHEMA_URL,
      name: "studio.weather",
      version: "0.2.0",
      displayName: "Weather",
      description: "Forecast plugin",
      extensions: {
        [COCO_EXTENSION_NAMESPACE]: {
          capabilities: {
            contract: "./contract.js",
            server: "./server.js",
            web: "./web.js",
            skills: "./skills",
          },
          permissions: {
            outboundUrls: ["https://api.open-meteo.com/"],
            toolsets: ["weather"],
          },
        },
      },
    };
    const sdkNormalized = normalizePluginManifest(raw);
    expect(sdkNormalized?.format).toBe("agent-plugins");
    expect(sdkNormalized?.title).toBe("Weather");
    expect(sdkNormalized?.capabilities?.web).toBe("./web.js");

    const parsed = parsePluginManifest(raw);
    expect(parsed.format).toBe("agent-plugins");
    expect(parsed.name).toBe("studio.weather");
    expect(parsed.title).toBe("Weather");
    expect(parsed.capabilities?.server).toBe("./server.js");
    expect(parsed.permissions?.toolsets).toEqual(["weather"]);
  });

  it("validates a minimal 1.1.0 plugin directory with skills, mcp.json, and hooks.json", async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, "skills", "greet"), { recursive: true });
      writeFileSync(
        join(dir, "plugin.json"),
        JSON.stringify({
          $schema: AGENT_PLUGIN_SCHEMA_URL,
          name: "my-portable-plugin",
          version: "1.0.0",
          displayName: "Portable Plugin",
        }),
      );
      writeFileSync(join(dir, "skills", "greet", "SKILL.md"), "# Greet\n");
      writeFileSync(
        join(dir, "mcp.json"),
        JSON.stringify({
          $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
          mcpServers: {
            local: {
              type: "stdio",
              command: "node",
              args: ["${PLUGIN_ROOT}/server.mjs"],
              cwd: "${PLUGIN_ROOT}",
            },
          },
        }),
      );
      writeFileSync(
        join(dir, "hooks.json"),
        JSON.stringify({
          $schema: AGENT_PLUGIN_HOOKS_SCHEMA_URL,
          hooks: {
            PreToolUse: [{ command: "node", args: ["${PLUGIN_ROOT}/hook.mjs"] }],
          },
        }),
      );
      expect(checkPluginDirectory(dir)).toEqual([]);
      expect(loadHooksConfigFromDir(dir)?.hooks.PreToolUse).toHaveLength(1);
    });
  });

  it("rejects invalid mcp.json env overrides and unknown hook events", () => {
    expect(
      McpConfigSchema.safeParse({
        $schema: AGENT_PLUGIN_MCP_SCHEMA_URL,
        mcpServers: {
          bad: {
            type: "stdio",
            command: "node",
            env: { PLUGIN_ROOT: "/hack" },
          },
        },
      }).success,
    ).toBe(false);

    expect(
      HooksConfigSchema.safeParse({
        $schema: AGENT_PLUGIN_HOOKS_SCHEMA_URL,
        hooks: {
          UnknownEvent: [{ command: "echo" }],
        },
      }).success,
    ).toBe(false);
  });
});

describe("MCP approval policy & escalation", () => {
  it("classifies MCP tool risk fail-closed", () => {
    expect(classifyMcpToolRisk({ readOnlyHint: true })).toBe("read");
    expect(classifyMcpToolRisk({ destructiveHint: true })).toBe("destructive");
    expect(classifyMcpToolRisk({ readOnlyHint: true, destructiveHint: true })).toBe("destructive");
    expect(classifyMcpToolRisk(undefined)).toBe("write");
  });

  it("resolves mode hierarchy and escalates exceeding calls", () => {
    const policy = {
      defaultMode: "always_ask" as const,
      perPlugin: { "studio.reader": "read_only_auto" as const },
      perServer: { "studio.reader/admin": "always_ask" as const },
    };
    expect(resolveMcpApprovalMode(policy, "other", "srv")).toBe("always_ask");
    expect(resolveMcpApprovalMode(policy, "studio.reader", "query")).toBe("read_only_auto");
    expect(resolveMcpApprovalMode(policy, "studio.reader", "admin")).toBe("always_ask");

    expect(evaluateMcpToolApproval("read", "read_only_auto").needsApproval).toBe(false);
    expect(evaluateMcpToolApproval("write", "read_only_auto")).toEqual({
      needsApproval: true,
      riskLevel: "medium",
    });
    expect(evaluateMcpToolApproval("destructive", "read_only_auto")).toEqual({
      needsApproval: true,
      riskLevel: "high",
    });
    expect(evaluateMcpToolApproval("destructive", "allow_all").needsApproval).toBe(false);
  });

  it("auto-approves read MCP tool under read_only_auto and asks in chat for write", async () => {
    const required: string[] = [];
    const descriptor = {
      toolName: "mcp_demo_srv_fetch",
      originalName: "fetch",
      pluginName: "demo",
      serverName: "srv",
      description: "Read item",
      inputSchema: { type: "object" },
      risk: "read" as const,
    };
    const writeDescriptor = {
      ...descriptor,
      toolName: "mcp_demo_srv_delete",
      originalName: "delete",
      risk: "destructive" as const,
    };
    const fakeMcpHost = {
      findTool: (name: string) =>
        name === descriptor.toolName
          ? descriptor
          : name === writeDescriptor.toolName
            ? writeDescriptor
            : undefined,
    } as never;

    const controller = createApprovalController({
      timeoutMs: 5000,
      getActiveTurnId: () => "turn-1",
      mcpHost: fakeMcpHost,
      getMcpPolicy: () => ({ defaultMode: "read_only_auto" }),
      onRequired: (rec) => {
        required.push(rec.toolName);
        controller.resolve(rec.approvalId, "deny");
      },
      onResolved: () => {},
    });

    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    controller.extension({
      on: (name: string, fn: (event: unknown) => Promise<unknown>) => {
        if (name === "tool_call") handler = fn;
      },
    } as never);

    const readResult = await handler?.({
      toolCallId: "tc-1",
      toolName: descriptor.toolName,
      input: {},
    });
    expect(readResult).toBeUndefined();
    expect(required).toEqual([]);

    const writeResult = (await handler?.({
      toolCallId: "tc-2",
      toolName: writeDescriptor.toolName,
      input: { id: "1" },
    })) as { block?: boolean } | undefined;
    expect(writeResult?.block).toBe(true);
    expect(required).toEqual([writeDescriptor.toolName]);
  });

  it("substitutes ${PLUGIN_ROOT} and ${PLUGIN_DATA} safely", () => {
    expect(
      substitutePluginVars("${PLUGIN_ROOT}/bin --data=${PLUGIN_DATA}", "/p/root", "/p/data"),
    ).toBe("/p/root/bin --data=/p/data");
  });

  it("blocks disallowed hook commands via host RunPolicy", async () => {
    await withTempDir(async (dir) => {
      const res = await runHookHandler({
        handler: { command: "rm", args: ["-rf", "/"] },
        payload: { hook_event_name: "PreToolUse" },
        pluginDir: dir,
        pluginDataDir: dir,
        policy: { allow: [{ command: "node" }] },
      });
      expect(res.blockReason).toContain("not in the host policy allowlist");
    });
  });

  it("persists user MCP servers and hook rules in server_state", async () => {
    await withTempDir(async (dir) => {
      const db = await openDomainDb({
        dbPath: join(dir, "coco.sqlite"),
        backupDir: join(dir, "backups"),
      });
      try {
        const store = createUserMcpHooksConfigStore(db);
        expect(store.listUserServers()).toEqual([]);
        const saved = store.saveUserServer({
          name: "deepwiki",
          enabled: true,
          config: { type: "streamable-http", url: "https://mcp.deepwiki.com/mcp" },
        });
        expect(saved.name).toBe("deepwiki");
        expect(store.listUserServers()).toHaveLength(1);
        store.saveUserServer({ ...saved, enabled: false });
        expect(store.getUserServer("deepwiki")?.enabled).toBe(false);
        expect(store.removeUserServer("deepwiki")).toBe(true);
        expect(store.listUserServers()).toEqual([]);

        const rule = store.saveUserHook({
          eventName: "UserPromptSubmit",
          command: "node",
          args: ["hook.mjs"],
        });
        expect(store.listUserHooks()).toHaveLength(1);
        store.saveUserHook({ ...rule, enabled: false });
        expect(store.listUserHooks()[0]?.enabled).toBe(false);
        expect(store.removeUserHook(rule.id)).toBe(true);
        expect(store.listUserHooks()).toEqual([]);
      } finally {
        db.close();
      }
    });
  });
});
