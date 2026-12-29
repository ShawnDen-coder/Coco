import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSanitizedChildEnv,
  createCliConnector,
  redactSecret,
} from "../src/connectors/cli-connector.js";
import { createConnectorRegistry } from "../src/domain/connector-registry.js";
import { createServerSecretCredentialPort } from "../src/domain/credentials.js";
import { isConnectorError } from "../src/errors.js";

function makeFakeCli() {
  const dir = mkdtempSync(join(tmpdir(), "coco-cli-test-"));
  const scriptPath = join(dir, "fake-cli.mjs");
  const countPath = join(dir, "write-count.txt");
  writeFileSync(
    scriptPath,
    `import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const cmd = args[0];
if (cmd === "commands") {
  console.log(JSON.stringify({ commands: ["inspect", "mutate"] }));
} else if (cmd === "inspect") {
  console.log(JSON.stringify({
    args,
    hasToken: Boolean(process.env.FAKE_CLI_TOKEN),
    leakedCocoToken: Boolean(process.env.COCO_ACCESS_TOKEN),
    leakedLlmKey: Boolean(process.env.DEEPSEEK_API_KEY),
  }));
} else if (cmd === "mutate" && args.includes("--dry-run")) {
  console.log(JSON.stringify({ dryRun: true, diff: [{ field: "status", before: "a", after: "b" }] }));
} else if (cmd === "mutate-unknown") {
  const prev = (() => { try { return Number(readFileSync(${JSON.stringify(countPath)}, "utf8")); } catch { return 0; } })();
  writeFileSync(${JSON.stringify(countPath)}, String(prev + 1), "utf8");
  console.error("ambiguous failure leaking " + (process.env.FAKE_CLI_TOKEN ?? ""));
  process.exit(7);
} else if (cmd === "mutate-bad-json") {
  console.log("not-json");
} else if (cmd === "mutate-secret-err") {
  console.error("bad auth token=" + (process.env.FAKE_CLI_TOKEN ?? ""));
  process.exit(1);
} else {
  console.error("unknown command");
  process.exit(2);
}
`,
    "utf8",
  );
  return {
    dir,
    scriptPath,
    readWriteCount: () => {
      try {
        return Number(readFileSync(countPath, "utf8"));
      } catch {
        return 0;
      }
    },
  };
}

describe("CliConnector", () => {
  it("isolates child env secrets, redacts stderr, supports JSON commands, and enforces unknown_outcome without retry", async () => {
    const cliFixture = makeFakeCli();
    const prevAccess = process.env.COCO_ACCESS_TOKEN;
    const prevDeepSeek = process.env.DEEPSEEK_API_KEY;
    process.env.COCO_ACCESS_TOKEN = "parent-secret-token";
    process.env.DEEPSEEK_API_KEY = "parent-deepseek-key";

    try {
      const env = buildSanitizedChildEnv("FAKE_CLI_TOKEN", "scoped-token-xyz", process.env);
      expect(env.FAKE_CLI_TOKEN).toBe("scoped-token-xyz");
      expect(env.COCO_ACCESS_TOKEN).toBeUndefined();
      expect(env.DEEPSEEK_API_KEY).toBeUndefined();
      expect(redactSecret("oops scoped-token-xyz", "scoped-token-xyz")).toBe("oops [REDACTED]");

      const creds = createServerSecretCredentialPort(
        new Map([
          ["fake-cli:default", "scoped-token-xyz"],
          ["fake-cli-sub:default", "scoped-token-xyz"],
          ["fake-cli-denied:default", "scoped-token-xyz"],
        ]),
      );
      const registry = createConnectorRegistry({ credentialPort: creds, maxReadRetries: 1 });
      const connector = createCliConnector({
        system: "fake-cli",
        executable: process.execPath,
        credentialMode: "server_secret",
        credentialEnvName: "FAKE_CLI_TOKEN",
        supportedScopes: ["default"],
        requestTimeoutMs: 5_000,
      });
      registry.register(connector.descriptor, { ownerId: "acme.fake-cli" });

      const cmds = await registry.runRead("fake-cli", "default", (ctx) =>
        connector.runReadJson<{ commands: string[] }>(ctx, [
          cliFixture.scriptPath,
          "commands",
          "--json",
        ]),
      );
      expect(cmds).toEqual({ commands: ["inspect", "mutate"] });

      // Directly test helper wrappers with allowedSubcommands set to script-first fixture.
      const subConnector = createCliConnector({
        system: "fake-cli-sub",
        executable: process.execPath,
        credentialMode: "server_secret",
        credentialEnvName: "FAKE_CLI_TOKEN",
        supportedScopes: ["default"],
        allowedSubcommands: [cliFixture.scriptPath],
        policy: { allow: [{ command: process.execPath }] },
        requestTimeoutMs: 5_000,
      });
      registry.register(subConnector.descriptor, { ownerId: "acme.fake-cli" });

      const inspectRes = await registry.runRead("fake-cli-sub", "default", (ctx) =>
        subConnector.runReadJson<{
          hasToken: boolean;
          leakedCocoToken: boolean;
          leakedLlmKey: boolean;
        }>(ctx, [cliFixture.scriptPath, "inspect", "--json"]),
      );
      expect(inspectRes).toMatchObject({
        hasToken: true,
        leakedCocoToken: false,
        leakedLlmKey: false,
      });

      const dryRun = await registry.runRead("fake-cli-sub", "default", (ctx) =>
        subConnector.dryRunDiff<{ dryRun: boolean }>(ctx, [cliFixture.scriptPath, "mutate"]),
      );
      expect(dryRun.dryRun).toBe(true);

      // Exit code 7 on write maps to unknown_outcome, redacts stderr, and NEVER retries.
      let caught: unknown;
      try {
        await registry.runWrite("fake-cli-sub", "default", (ctx) =>
          subConnector.runWriteJson(ctx, [cliFixture.scriptPath, "mutate-unknown"]),
        );
      } catch (err) {
        caught = err;
      }
      expect(isConnectorError(caught)).toBe(true);
      if (isConnectorError(caught)) {
        expect(caught.kind).toBe("unknown_outcome");
        expect(caught.message).toContain("[REDACTED]");
        expect(caught.message).not.toContain("scoped-token-xyz");
      }
      expect(cliFixture.readWriteCount()).toBe(1);

      // Invalid JSON after write exit 0 also becomes unknown_outcome.
      await expect(
        registry.runWrite("fake-cli-sub", "default", (ctx) =>
          subConnector.runWriteJson(ctx, [cliFixture.scriptPath, "mutate-bad-json"]),
        ),
      ).rejects.toMatchObject({ kind: "unknown_outcome" });

      // Disallowed subcommand & NUL byte blocked before spawning.
      await expect(
        registry.runRead("fake-cli-sub", "default", (ctx) =>
          subConnector.runReadJson(ctx, ["other-script.mjs"]),
        ),
      ).rejects.toMatchObject({ kind: "client_error" });
      await expect(
        registry.runRead("fake-cli-sub", "default", (ctx) =>
          subConnector.runReadJson(ctx, [cliFixture.scriptPath, "bad\0arg"]),
        ),
      ).rejects.toMatchObject({ kind: "client_error" });

      // Policy deny blocks execution before spawning.
      const deniedConnector = createCliConnector({
        system: "fake-cli-denied",
        executable: process.execPath,
        credentialMode: "server_secret",
        credentialEnvName: "FAKE_CLI_TOKEN",
        supportedScopes: ["default"],
        policy: { deny: [{ command: process.execPath }] },
      });
      registry.register(deniedConnector.descriptor);
      await expect(
        registry.runRead("fake-cli-denied", "default", (ctx) =>
          deniedConnector.runReadJson(ctx, [cliFixture.scriptPath]),
        ),
      ).rejects.toMatchObject({ kind: "client_error" });
    } finally {
      if (prevAccess === undefined) delete process.env.COCO_ACCESS_TOKEN;
      else process.env.COCO_ACCESS_TOKEN = prevAccess;
      if (prevDeepSeek === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevDeepSeek;
      rmSync(cliFixture.dir, { recursive: true, force: true });
    }
  });
});
