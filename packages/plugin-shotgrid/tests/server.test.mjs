import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_BIND_PROJECT,
  OP_CREATE,
  OP_EXPLAIN,
  OP_FIND,
  OP_GET,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
} from "../dist/contract.js";
import { resolveShotGridCommand } from "../dist/server/cli.js";
import { createShotGridServerFacet } from "../dist/server.js";

import { projectCli } from "./fixtures/project-cli.mjs";

function collectOps(facet, resourceProvider) {
  const ops = new Map();
  facet.declare({
    resourceProvider,
    operation: (def) => ops.set(def.operationId, def),
    connector: () => {},
    uiAction: () => {},
    runsOf: () => {},
    onDispose: () => {},
  });
  return ops;
}

describe("studio.shotgrid serverFacet", () => {
  it("does not expose local CLI profiles to agents even with a caller-supplied plugin scope", async () => {
    const calls = [];
    const ops = collectOps(
      createShotGridServerFacet({
        env: {},
        runCli: async (args) => {
          calls.push(args);
          return { exitCode: 0, stdout: '{"ok":true}', stderr: "" };
        },
      }),
    );
    const ctx = {
      scope: "plugin:studio.shotgrid",
      principal: { kind: "user", actorId: "coco-agent", authMode: "local" },
    };
    for (const id of [OP_AUTH_LIST, OP_AUTH_USE, OP_AUTH_LOGOUT]) {
      const result = await ops.get(id).execute({ name: "demo" }, ctx);
      assert.equal(result.outcome, "rejected");
    }
    assert.deepEqual(calls, []);
  });
  it("reports unauthenticated status cleanly on exit code 3", async () => {
    const ops = collectOps(
      createShotGridServerFacet({
        runCli: async () => ({
          exitCode: 3,
          stdout: JSON.stringify({
            ok: false,
            error: { code: "AUTH_REQUIRED", message: "Not authenticated" },
          }),
          stderr: "",
        }),
      }),
    );

    const res = await ops.get(OP_AUTH_STATUS).execute({});
    assert.equal(res.outcome, "confirmed");
    assert.equal(res.data.authenticated, false);
    assert.equal(res.data.code, "AUTH_REQUIRED");
  });

  it("rejects invalid entity/field names and unconfirmed creates", () => {
    const ops = collectOps(
      createShotGridServerFacet({
        runCli: async () => ({ exitCode: 0, stdout: '{"ok":true,"data":{}}', stderr: "" }),
      }),
    );

    assert.equal(
      ops.get(OP_EXPLAIN).inputSchema.safeParse({ target: "Task;rm -rf" }).success,
      false,
    );
    assert.equal(
      ops.get(OP_PREVIEW_CREATE).inputSchema.safeParse({ entity: "Shot", data: { "bad-key": 1 } })
        .success,
      false,
    );
    assert.equal(
      ops.get(OP_CREATE).inputSchema.safeParse({ entity: "Shot", data: { code: "010" } }).success,
      false,
    );
  });

  it("sends dry-run payload via stdin and never retries exit code 7 on write", async () => {
    const calls = [];
    const ops = collectOps(
      createShotGridServerFacet({
        env: { SHOTGRID_BASE_URL: "https://fixture.example" },
        runCli: async (args, opts) => {
          calls.push({ args, stdin: opts?.stdin });
          if (args.includes("-n")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                ok: true,
                data: {
                  dryRun: true,
                  action: "create",
                  target: { type: "Ticket" },
                  changes: [{ field: "title", operation: "set", proposed: "Test" }],
                },
              }),
              stderr: "",
            };
          }
          return {
            exitCode: 7,
            stdout: JSON.stringify({
              ok: false,
              error: { code: "WRITE_OUTCOME_UNKNOWN", message: "Request timed out" },
            }),
            stderr: "",
          };
        },
      }),
    );

    const preview = await ops
      .get(OP_PREVIEW_CREATE)
      .execute({ entity: "Ticket", data: { title: "Test" }, returnFields: [] });
    assert.equal(preview.outcome, "confirmed");
    assert.equal(preview.data.dryRun, true);
    assert.equal(typeof preview.data.previewToken, "string");
    assert.deepEqual(calls[0].args, ["create", "-f", "-", "-n", "--no-input", "--json"]);

    // Rejects creates without a valid previewToken.
    assert.equal(
      ops.get(OP_CREATE).inputSchema.safeParse({
        entity: "Ticket",
        data: { title: "Test" },
        returnFields: [],
        confirmed: true,
      }).success,
      false,
    );

    const createRes = await ops.get(OP_CREATE).execute({
      entity: "Ticket",
      data: { title: "Test" },
      returnFields: [],
      confirmed: true,
      previewToken: preview.data.previewToken,
    });
    assert.equal(createRes.outcome, "unknown");
    assert.match(createRes.recoveryHint, /exit 7/);
    // Strictly one write invocation (no auto-retry).
    assert.equal(calls.length, 2);

    const recent = await ops.get(OP_RECENT_CREATES).execute({});
    assert.equal(recent.data.items.length, 1);
    assert.equal(recent.data.items[0].status, "unknown");
  });

  it("limits recent creates to the requesting actor without exposing actor keys", async () => {
    const ops = collectOps(
      createShotGridServerFacet({
        env: { SHOTGRID_BASE_URL: "https://fixture.example" },
        runCli: async (args) => ({
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            meta: { outcome: args.includes("-n") ? "not_attempted" : "confirmed" },
            data: args.includes("-n")
              ? { dryRun: true, action: "create", target: { type: "Ticket" } }
              : { type: "Ticket", id: 42 },
          }),
          stderr: "",
        }),
      }),
    );
    const alice = { principal: { actorId: "alice", authMode: "team" } };
    const bob = { principal: { actorId: "bob", authMode: "team" } };
    const request = { entity: "Ticket", data: { title: "Private" }, returnFields: [] };
    const preview = await ops.get(OP_PREVIEW_CREATE).execute(request, alice);
    const result = await ops
      .get(OP_CREATE)
      .execute({ ...request, previewToken: preview.data.previewToken, confirmed: true }, alice);
    assert.equal(result.outcome, "confirmed");
    const recent = ops.get(OP_RECENT_CREATES);
    assert.deepEqual((await recent.execute({}, bob)).data.items, []);
    const {
      data: { items },
    } = await recent.execute({}, alice);
    assert.equal(items.length, 1);
    assert.equal(items[0].summary, "Private");
    assert.equal("actorKey" in items[0], false);
  });

  it("isolates team resource bindings even on the same site and project", async () => {
    let provider;
    const ops = collectOps(
      createShotGridServerFacet({
        env: {},
        runCli: async (args, { stdin, env }) => ({
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify(projectCli(args, stdin, env)),
        }),
      }),
      (p) => {
        provider = p;
      },
    );
    const context = (actorId) => ({
      scope: "plugin:studio.shotgrid",
      principal: { kind: "user", actorId, authMode: "team" },
    });
    const first = context("first");
    const second = context("second");
    const connect = async (ctx) => {
      const login = await ops.get(OP_AUTH_CONNECT).execute(
        {
          method: "session",
          baseUrl: "https://fixture.example",
          sessionToken: "synthetic-token",
        },
        ctx,
      );
      assert.equal(login.outcome, "confirmed");
      assert.equal(
        (await ops.get(OP_BIND_PROJECT).execute({ project: "Example" }, ctx)).outcome,
        "confirmed",
      );
      return provider.source(ctx.principal);
    };
    const one = await connect(first);
    assert.equal(one.scope, "101");
    assert.equal(provider.source(second.principal), null);
    const two = await connect(second);
    assert.notEqual(two.connectionRevision, one.connectionRevision);
    assert.deepEqual(provider.source(first.principal), one);
    await ops.get(OP_AUTH_DISCONNECT).execute({}, second);
    assert.equal(provider.source(second.principal), null);
    assert.deepEqual(provider.source(first.principal), one);
  });

  it("isolates team-mode in-memory credentials per actor and keeps filters immutable", async () => {
    const ops = collectOps(
      createShotGridServerFacet({
        runCli: async (args, opts) => {
          if (args[0] === "auth" && args[1] === "status") {
            if (opts?.env?.SHOTGRID_SESSION_TOKEN) {
              return {
                exitCode: 0,
                stdout: JSON.stringify({
                  ok: true,
                  data: {
                    source: "environment",
                    site: opts.env.SHOTGRID_BASE_URL,
                    method: "session",
                  },
                }),
                stderr: "",
              };
            }
            return {
              exitCode: 3,
              stdout: '{"ok":false,"error":{"code":"AUTH_REQUIRED"}}',
              stderr: "",
            };
          }
          if (args[0] === "find") {
            return { exitCode: 0, stdout: '{"ok":true,"data":[]}', stderr: "" };
          }
          return { exitCode: 1, stdout: "", stderr: "unexpected" };
        },
      }),
    );

    const alice = { principal: { actorId: "alice", authMode: "team" } };
    const bob = { principal: { actorId: "bob", authMode: "team" } };
    const ok = await ops
      .get(OP_AUTH_CONNECT)
      .execute(
        { method: "session", baseUrl: "https://sg.example.com", sessionToken: "alice-tok" },
        alice,
      );
    assert.equal(ok.outcome, "confirmed");
    assert.equal((await ops.get(OP_AUTH_STATUS).execute({}, alice)).data.authenticated, true);
    assert.equal((await ops.get(OP_AUTH_STATUS).execute({}, bob)).data.authenticated, false);

    // Reject invalid fields instead of silently dropping them, and keep filters immutable.
    assert.equal(
      ops.get(OP_FIND).inputSchema.safeParse({ entity: "Shot", fields: ["bad-field!"] }).success,
      false,
    );
    const originalFilters = [["code", "is", "010"]];
    const parsedFind = ops.get(OP_FIND).inputSchema.safeParse({
      entity: "Shot",
      projectId: 101,
      filters: originalFilters,
    });
    assert.equal(parsedFind.success, true);
    assert.equal(originalFilters.length, 1);
    assert.equal(parsedFind.data.filters.length, 2);
  });

  it("lists, validates, switches, and logs out local auth profiles", async () => {
    const calls = [];
    const ops = collectOps(
      createShotGridServerFacet({
        runCli: async (args) => {
          calls.push(args);
          if (args[1] === "list") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                ok: true,
                data: {
                  current: "studio",
                  profiles: [
                    {
                      name: "studio",
                      site: "https://sg.example.com",
                      method: "password",
                      expiresAt: 1_800_000_000,
                    },
                  ],
                },
              }),
              stderr: "",
            };
          }
          if (args[1] === "use") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                ok: true,
                data: {
                  name: args[2],
                  site: "https://sg.example.com",
                  method: "password",
                  expiresAt: 1_800_000_000,
                },
              }),
              stderr: "",
            };
          }
          if (args[1] === "logout") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({ ok: true, data: { removed: "studio" } }),
              stderr: "",
            };
          }
          return { exitCode: 1, stdout: "", stderr: "unexpected" };
        },
      }),
    );

    assert.equal(ops.get(OP_AUTH_USE).inputSchema.safeParse({ name: "../bad" }).success, false);
    assert.equal(ops.get(OP_AUTH_USE).inputSchema.safeParse({ name: "studio_01" }).success, true);

    const settings = {
      scope: "plugin:studio.shotgrid",
      principal: { kind: "user", actorId: "local-user", authMode: "local" },
    };
    const listRes = await ops.get(OP_AUTH_LIST).execute({}, settings);
    assert.equal(listRes.outcome, "confirmed");
    assert.equal(listRes.data.current, "studio");
    assert.equal(listRes.data.profiles.length, 1);

    const useRes = await ops.get(OP_AUTH_USE).execute({ name: "studio_01" }, settings);
    assert.equal(useRes.outcome, "confirmed");
    assert.deepEqual(calls[1], ["auth", "use", "studio_01", "--json"]);

    const logoutRes = await ops.get(OP_AUTH_LOGOUT).execute({}, settings);
    assert.equal(logoutRes.outcome, "confirmed");
    assert.equal(logoutRes.data.removed, "studio");
    assert.deepEqual(calls[2], ["auth", "logout", "--json"]);
  });

  it("connects via in-memory env vars, isolates credential groups, redacts secrets, and disconnects", async () => {
    let lastEnv = null;
    const ops = collectOps(
      createShotGridServerFacet({
        env: {
          PATH: "/usr/bin",
          SHOTGRID_BIN: "/custom/shotgrid",
          SHOTGRID_SESSION_TOKEN: "stale-token-should-clear",
        },
        runCli: async (args, opts) => {
          lastEnv = opts?.env ?? {};
          if (args[0] === "auth" && args[1] === "status") {
            if (lastEnv.SHOTGRID_SCRIPT_KEY === "super-secret-key") {
              return {
                exitCode: 0,
                stdout: JSON.stringify({
                  ok: true,
                  data: {
                    source: "environment",
                    site: lastEnv.SHOTGRID_BASE_URL,
                    method: "script",
                    accessExpiresAt: 1_800_000_000,
                    verified: true,
                  },
                }),
                stderr: "",
              };
            }
            return {
              exitCode: 3,
              stdout: "",
              stderr: `Invalid key: ${lastEnv.SHOTGRID_SCRIPT_KEY ?? "none"}`,
            };
          }
          return { exitCode: 1, stdout: "", stderr: "unexpected" };
        },
      }),
    );

    // Rejects invalid URL and missing credentials.
    assert.equal(
      ops.get(OP_AUTH_CONNECT).inputSchema.safeParse({
        method: "script",
        baseUrl: "ftp://bad.example.com",
        scriptName: "bot",
        scriptKey: "k",
      }).success,
      false,
    );
    assert.equal(
      ops.get(OP_AUTH_CONNECT).inputSchema.safeParse({
        method: "session",
        baseUrl: "https://sg.example.com",
        sessionToken: "",
      }).success,
      false,
    );

    // Failed connect redacts secret and does not save credentials.
    const failRes = await ops.get(OP_AUTH_CONNECT).execute({
      method: "script",
      baseUrl: "https://sg.example.com",
      scriptName: "coco_bot",
      scriptKey: "wrong-secret-value",
    });
    assert.equal(failRes.outcome, "rejected");
    assert.equal(failRes.errorMessage.includes("wrong-secret-value"), false);
    assert.match(failRes.errorMessage, /\[REDACTED\]/);

    // Successful connect stores in memory and clears conflicting env vars while keeping SHOTGRID_BIN.
    const okRes = await ops.get(OP_AUTH_CONNECT).execute({
      method: "script",
      baseUrl: "https://sg.example.com",
      scriptName: "coco_bot",
      scriptKey: "super-secret-key",
    });
    assert.equal(okRes.outcome, "confirmed");
    assert.equal(okRes.data.authenticated, true);
    assert.equal(okRes.data.info.source, "memory");
    assert.equal(lastEnv.SHOTGRID_BIN, "/custom/shotgrid");
    assert.equal(lastEnv.SHOTGRID_SESSION_TOKEN, undefined);

    // Subsequent status check reuses in-memory env.
    const statusRes = await ops.get(OP_AUTH_STATUS).execute({});
    assert.equal(statusRes.data.authenticated, true);
    assert.equal(statusRes.data.info.source, "memory");

    // Disconnect clears memory env.
    const disconnectRes = await ops.get(OP_AUTH_DISCONNECT).execute({});
    assert.equal(disconnectRes.outcome, "confirmed");
    assert.equal(disconnectRes.data.cleared, true);
    const afterStatus = await ops.get(OP_AUTH_STATUS).execute({});
    assert.equal(afterStatus.data.authenticated, false);
  });

  it("emits pinned uiHint metadata for find/get/preview and recovery commands on exit 7", async () => {
    const ops = collectOps(
      createShotGridServerFacet({
        env: { SHOTGRID_BASE_URL: "https://fixture.example" },
        runCli: async (args) => {
          if (args[0] === "find") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({ ok: true, data: [{ type: "Task", id: 1 }] }),
              stderr: "",
            };
          }
          if (args[0] === "get") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                ok: true,
                data: { type: "Task", id: 1, content: "Layout" },
              }),
              stderr: "",
            };
          }
          if (args[0] === "create" && args.includes("-n")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                ok: true,
                data: { dryRun: true, action: "create", target: { type: "Task" } },
              }),
              stderr: "",
            };
          }
          if (args[0] === "create" && args.includes("-y")) {
            return {
              exitCode: 7,
              stdout: "",
              stderr: JSON.stringify({
                ok: false,
                error: {
                  code: "WRITE_OUTCOME_UNKNOWN",
                  message: "connection lost",
                  recovery: { command: ["shotgrid", "find", "Task", "-w", "content=Test"] },
                },
              }),
            };
          }
          return { exitCode: 1, stdout: "", stderr: "unexpected" };
        },
      }),
    );

    const findRes = await ops
      .get(OP_FIND)
      .execute({ entity: "Task", fields: ["content"], filters: [], limit: 10, page: 1 });
    assert.equal(findRes.details.uiHint.view, "table");
    assert.equal(findRes.details.uiHint.pinned, true);

    const getRes = await ops.get(OP_GET).execute({ entity: "Task", id: 1, fields: [] });
    assert.equal(getRes.details.uiHint.view, "record");
    assert.equal(getRes.details.uiHint.title, "Task/1");

    const prevRes = await ops
      .get(OP_PREVIEW_CREATE)
      .execute({ entity: "Task", data: { content: "Test" }, returnFields: [] });
    assert.equal(prevRes.details.uiHint.view, "diff");

    const createUnknown = await ops.get(OP_CREATE).execute({
      entity: "Task",
      data: { content: "Test" },
      returnFields: [],
      confirmed: true,
      previewToken: prevRes.data.previewToken,
    });
    assert.equal(createUnknown.outcome, "unknown");
    assert.equal(createUnknown.details.uiHint.view, "recovery");
    assert.deepEqual(createUnknown.details.uiHint.recoveryCommand, [
      "shotgrid",
      "find",
      "Task",
      "-w",
      "content=Test",
    ]);
  });
});

describe("resolveShotGridCommand precedence", () => {
  it("prefers SHOTGRID_BIN over managed CLI, and managed CLI over PATH", () => {
    const dir = mkdtempSync(join(tmpdir(), "coco-sg-resolve-"));
    try {
      const managedEntry = join(
        dir,
        "tools",
        "shotgrid-cli",
        "node_modules",
        "shotgrid-cli",
        "dist",
        "main.js",
      );
      mkdirSync(join(managedEntry, ".."), { recursive: true });
      writeFileSync(managedEntry, "// managed", "utf8");

      assert.deepEqual(resolveShotGridCommand({ SHOTGRID_BIN: "/custom/sg" }, dir), {
        command: "/custom/sg",
        prefixArgs: [],
      });
      assert.deepEqual(resolveShotGridCommand({}, dir), {
        command: process.execPath,
        prefixArgs: [managedEntry],
      });
      assert.deepEqual(resolveShotGridCommand({ APPDATA: "" }), {
        command: "shotgrid",
        prefixArgs: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
