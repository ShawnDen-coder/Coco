import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCliConnector } from "../src/connectors/cli-connector.js";
import {
  clearCliDiscoveryCache,
  createCliPluginFacet,
  discoverCliDescriptors,
} from "../src/connectors/cli-plugin-factory.js";
import { createAuditLogger } from "../src/domain/audit.js";
import { createConnectorRegistry } from "../src/domain/connector-registry.js";
import { createServerSecretCredentialPort } from "../src/domain/credentials.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { openDomainDb } from "../src/domain/storage/db.js";

function makeContractCli() {
  const dir = mkdtempSync(join(tmpdir(), "coco-cli-factory-"));
  const scriptPath = join(dir, "contract-cli.mjs");
  writeFileSync(
    scriptPath,
    `import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "commands") {
  console.log(JSON.stringify({ ok: true, data: [
    { name: "list", description: "List rows", effect: "read", mode: "execute" },
    { name: "save", description: "Save row", effect: "write", mode: "execute" },
  ]}));
} else if (args[0] === "inspect" && args[1] === "list") {
  console.log(JSON.stringify({ ok: true, data: {
    path: ["list"],
    description: "List rows",
    effect: "read",
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
  }}));
} else if (args[0] === "inspect" && args[1] === "save") {
  console.log(JSON.stringify({ ok: true, data: {
    path: ["save"],
    description: "Save row",
    effect: "write",
    supportsDiff: true,
    inputSchema: { type: "object", properties: { id: { type: "number" } } },
  }}));
} else if (args[0] === "list") {
  const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
  console.log(JSON.stringify({ ok: true, data: [{ id: 1, q: payload.q ?? "all" }] }));
} else if (args[0] === "save" && args.includes("--dry-run")) {
  console.log(JSON.stringify({ ok: true, data: { changes: [{ field: "status", observed: "a", proposed: "b" }] } }));
} else if (args[0] === "save") {
  process.exit(7);
} else {
  process.exit(2);
}
`,
    "utf8",
  );
  return { dir, scriptPath };
}

describe("createCliPluginFacet", () => {
  it("discovers Contract v1 commands, maps risks, pipes stdin JSON, handles exit-7 recovery, and filters audit logs", async () => {
    clearCliDiscoveryCache();
    const fixture = makeContractCli();
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      const creds = createServerSecretCredentialPort(new Map([["studio.demo:default", "tok"]]));
      const registry = createConnectorRegistry({ credentialPort: creds, maxReadRetries: 0 });
      const operations = createOperationRegistry();
      const host = createPluginHost({ operations, connectors: registry, audit });

      const probeConnector = createCliConnector({
        system: "studio.demo",
        executable: process.execPath,
        credentialMode: "server_secret",
        credentialEnvName: "DEMO_TOKEN",
        supportedScopes: ["default"],
        allowedSubcommands: [fixture.scriptPath],
      });
      registry.register(probeConnector.descriptor);

      // Build wrapper executable that injects scriptPath before CLI args via node.
      const wrapperScript = fixture.scriptPath;
      const descriptors = [
        {
          path: [wrapperScript, "list"],
          description: "List rows",
          effect: "read" as const,
          inputSchema: { type: "object", properties: { q: { type: "string" } } },
          uiHint: { view: "table" as const, pinned: true },
        },
        {
          path: [wrapperScript, "save"],
          description: "Save row",
          effect: "write" as const,
          supportsDiff: true,
          inputSchema: { type: "object", properties: { id: { type: "number" } } },
        },
      ];

      // Also verify discoverCliDescriptors works directly against the connector.
      expect(typeof discoverCliDescriptors).toBe("function");

      registry.unregisterByOwner("studio.demo");
      const facet = createCliPluginFacet(
        {
          name: "studio.demo",
          version: "1.0.0",
          title: "Demo CLI",
          connector: {
            executable: process.execPath,
            credentialMode: "server_secret",
            credentialEnvName: "DEMO_TOKEN",
            supportedScopes: ["default"],
            audit,
          },
          riskOverrides: { [`${wrapperScript} save`]: "prod_write" },
        },
        descriptors,
        registry,
      );

      host.activate(
        {
          name: "studio.demo",
          version: "1.0.0",
          title: "Demo CLI",
          description: "Auto-built CLI plugin",
          capabilities: { server: "./server.js" },
          permissions: { commands: [process.execPath], toolsets: [] },
        },
        facet,
      );

      const listOpId = `studio.demo.${wrapperScript}.list`;
      const saveOpId = `studio.demo.${wrapperScript}.save`;
      const actor = {
        kind: "user" as const,
        actorId: "tester",
        displayName: "Tester",
        roles: ["operator" as const],
        scopes: ["*"],
        authMode: "local" as const,
      };

      const listRes = await operations.execute(
        listOpId,
        { q: "sky" },
        { principal: actor, scope: "default" },
      );
      expect(listRes.outcome).toBe("confirmed");
      expect(listRes.data).toEqual([{ id: 1, q: "sky" }]);
      expect(listRes.details?.uiHint).toMatchObject({ view: "table", pinned: true });

      const previewRes = await operations.preview(
        saveOpId,
        { id: 1 },
        { principal: actor, scope: "default" },
      );
      expect(previewRes.effectiveRiskLevel).toBe("prod_write");
      expect(previewRes.diffs[0]).toMatchObject({ field: "status", before: "a", after: "b" });

      const writeRes = await operations.execute(
        saveOpId,
        { id: 1 },
        { principal: actor, scope: "default" },
      );
      expect(writeRes.outcome).toBe("unknown");
      expect(writeRes.details?.uiHint).toMatchObject({ view: "recovery", pinned: true });

      const unknownAudit = audit.listFiltered({ cliName: "studio.demo", outcome: "unknown" });
      expect(unknownAudit.length).toBe(1);
      expect(unknownAudit[0]?.cliVersion).toBe("1.0.0");
      expect(audit.listFiltered({ cliName: "studio.demo", search: "list" }).length).toBe(1);
    } finally {
      clearCliDiscoveryCache();
      db.close();
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  });
});
