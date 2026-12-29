import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_CREATE,
  OP_EXPLAIN,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
} from "../contract.js";
import { createShotGridServerFacet } from "../server.js";

function collectOps(facet) {
  const ops = new Map();
  facet.declare({
    operation: (def) => ops.set(def.operationId, def),
    connector: () => {},
    uiAction: () => {},
    runsOf: () => {},
    onDispose: () => {},
  });
  return ops;
}

describe("studio.shotgrid serverFacet", () => {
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
    assert.equal(res.outcome, "applied");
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
    assert.equal(preview.outcome, "applied");
    assert.equal(preview.data.dryRun, true);
    assert.deepEqual(calls[0].args, ["create", "-f", "-", "-n", "--no-input", "--json"]);

    const createRes = await ops
      .get(OP_CREATE)
      .execute({ entity: "Ticket", data: { title: "Test" }, returnFields: [], confirmed: true });
    assert.equal(createRes.outcome, "unknown");
    assert.match(createRes.recoveryHint, /exit 7/);
    // Strictly one write invocation (no auto-retry).
    assert.equal(calls.length, 2);

    const recent = await ops.get(OP_RECENT_CREATES).execute({});
    assert.equal(recent.data.items.length, 1);
    assert.equal(recent.data.items[0].status, "unknown");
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

    const listRes = await ops.get(OP_AUTH_LIST).execute({});
    assert.equal(listRes.outcome, "applied");
    assert.equal(listRes.data.current, "studio");
    assert.equal(listRes.data.profiles.length, 1);

    const useRes = await ops.get(OP_AUTH_USE).execute({ name: "studio_01" });
    assert.equal(useRes.outcome, "applied");
    assert.deepEqual(calls[1], ["auth", "use", "studio_01", "--json"]);

    const logoutRes = await ops.get(OP_AUTH_LOGOUT).execute({});
    assert.equal(logoutRes.outcome, "applied");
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
    assert.equal(failRes.outcome, "failed");
    assert.equal(failRes.errorMessage.includes("wrong-secret-value"), false);
    assert.match(failRes.errorMessage, /\[REDACTED\]/);

    // Successful connect stores in memory and clears conflicting env vars while keeping SHOTGRID_BIN.
    const okRes = await ops.get(OP_AUTH_CONNECT).execute({
      method: "script",
      baseUrl: "https://sg.example.com",
      scriptName: "coco_bot",
      scriptKey: "super-secret-key",
    });
    assert.equal(okRes.outcome, "applied");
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
    assert.equal(disconnectRes.outcome, "applied");
    assert.equal(disconnectRes.data.cleared, true);
    const afterStatus = await ops.get(OP_AUTH_STATUS).execute({});
    assert.equal(afterStatus.data.authenticated, false);
  });
});
