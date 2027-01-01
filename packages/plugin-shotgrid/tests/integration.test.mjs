import assert from "node:assert/strict";
import { it } from "node:test";
import { createShotGridServerFacet } from "../dist/server.js";

const ok = (data, meta = {}) => ({
  exitCode: 0,
  stdout: JSON.stringify({ ok: true, data, meta }),
  stderr: "",
});
function setup(runCli, env = {}) {
  const ops = new Map();
  createShotGridServerFacet({ runCli, env }).declare({
    operation(op) {
      ops.set(op.operationId.split(".").at(-1), op);
    },
  });
  const parse = (name, input) => ops.get(name).inputSchema.safeParse(input);
  const run = (name, input = {}) => {
    const result = parse(name, input);
    assert.ok(result.success, result.error?.message);
    return ops.get(name).execute(result.data);
  };
  return { ops, run, parse };
}
it("separates installation, CLI contract and login; never drops read-only policy for memory auth", async () => {
  let probe = { exitCode: null, spawnError: "ENOENT" };
  const { run, parse } = setup(
    async (args, opts) => {
      if (args[0] === "--version") {
        assert.deepEqual(args, ["--version", "--json"]);
        return probe;
      }
      assert.equal(opts.env.SHOTGRID_READ_ONLY, "true");
      return ok({ source: "environment", site: "https://example.org", verified: true });
    },
    { SHOTGRID_READ_ONLY: "true" },
  );
  assert.equal((await run("cliStatus")).data.code, "CLI_UNAVAILABLE");
  probe = ok({ name: "shotgrid-cli", version: "1.0.0", contractVersion: 2 });
  assert.equal((await run("cliStatus")).data.code, "CLI_INCOMPATIBLE");
  probe = ok({ name: "shotgrid-cli", version: "0.3.2", contractVersion: 1 });
  assert.equal((await run("cliStatus")).data.ready, true);
  const credentials = {
    method: "session",
    baseUrl: "https://example.org",
    sessionToken: "test-only",
  };
  for (const baseUrl of [
    "http://example.org",
    "https://a:b@example.org",
    "https://example.org/foo",
  ])
    assert.equal(parse("authConnect", { ...credentials, baseUrl }).success, false);
  await run("authConnect", credentials);
  assert.equal((await run("authStatus")).data.info.source, "memory");
});
it("declares presentation units only for tasks and preserves the source minutes", async () => {
  const { run } = setup(async () => ok([{ id: 1, duration: 7200 }]));
  const result = await run("find", { entity: "Task" });
  assert.deepEqual(result.details.uiHint.columnFormats, {
    task_assignees: "person",
    duration: { type: "duration", minutesPerWorkday: 480 },
  });
  assert.equal(result.data.records[0].duration, 7200);
  assert.equal((await run("find", { entity: "Version" })).details.uiHint.columnFormats, undefined);
});

it("scopes nested filters with an outer AND, preserves unknown pagination and uses the correct schema operation", async () => {
  const calls = [];
  const { run, parse } = setup(async (args, opts) => {
    calls.push([args, opts.stdin && JSON.parse(opts.stdin)]);
    if (args[0] === "explain") return ok({ name: "code", type: "text" });
    if (args[0] === "summarize") return ok({ summaries: { id: 12 }, groups: [] });
    return ok([{ id: 1 }], { count: 1, hasMore: null });
  });
  const filters = {
    filter_operator: "any",
    filters: [
      ["code", "is", "A"],
      ["code", "is", "B"],
    ],
  };
  const common = { entity: "Shot", projectId: 101, filters };
  const order = [{ field_name: "code", direction: "asc" }];
  const result = await run("find", { ...common, order, limit: 1, page: 2 });
  assert.deepEqual(calls[0][1].filters, [filters, ["project", "is", { type: "Project", id: 101 }]]);
  assert.deepEqual(calls[0][1].order, order);
  assert.deepEqual(result.data.pagination, { count: 1, hasMore: null, page: 2, limit: 1 });
  const totals = await run("summarize", {
    ...common,
    summaryFields: [{ field: "id", type: "count" }],
    grouping: [{ field: "sg_status_list" }],
  });
  assert.equal(totals.data.summaries.id, 12);
  assert.deepEqual(calls[1][1].filters, calls[0][1].filters);
  assert.deepEqual(calls[1][0], ["summarize", "-f", "-", "--json"]);
  const schema = await run("explain", { target: "Shot.code", projectId: 101 });
  assert.notEqual(schema.details?.uiHint?.operationId, "studio.shotgrid.get");
  await run("entities", { projectId: 101, search: "Task", limit: 10, offset: 20 });
  assert.deepEqual(calls.at(-1)[0], [
    "entities",
    "-p",
    "101",
    "--search",
    "Task",
    "--limit",
    "10",
    "--offset",
    "20",
    "--json",
  ]);
  for (const invalid of [
    { projectId: 0 },
    { projectId: "101" },
    { filters: {} },
    { filters: "x" },
    { filters: ["wrong"] },
    { filters: { filter_operator: "any", filters: [null] } },
    { page: -1 },
    { order: [{}] },
  ])
    assert.equal(parse("find", { ...common, ...invalid }).success, false);
  assert.equal(parse("summarize", { ...common, summaryFields: [] }).success, false);
  await run("find", { entity: "Project", projectId: 101 });
  assert.deepEqual(calls.at(-1)[1].filters, [["id", "is", 101]]);
  await run("get", { entity: "Task", id: 7, retiredOnly: true });
  assert.deepEqual(calls.at(-1)[0], ["get", "Task/7", "--retired", "--json"]);
});

it("rejects changed preview targets, read-only writes and repeated create tokens", async () => {
  const env = { SHOTGRID_BASE_URL: "https://fixture.example" };
  let writes = 0;
  const { run, ops } = setup(async (args) => {
    if (args.includes("-n"))
      return ok({ action: "create", dryRun: true, target: { type: "Task" } });
    if (args[0] === "auth") return ok({ site: env.SHOTGRID_BASE_URL });
    writes++;
    return { exitCode: 0, stdout: "broken" };
  }, env);
  const create = { entity: "Task", data: { content: "Layout" } };
  const request = async () => ({
    ...create,
    confirmed: true,
    previewToken: (await run("previewCreate", create)).data.previewToken,
  });
  const first = await request();
  assert.equal((await run("create", { ...first, returnFields: ["code"] })).outcome, "rejected");
  env.SHOTGRID_BASE_URL = "https://other.example";
  assert.equal((await run("create", first)).outcome, "rejected");
  env.SHOTGRID_READ_ONLY = "on";
  assert.equal((await run("create", await request())).outcome, "rejected");
  delete env.SHOTGRID_READ_ONLY;
  const login = { method: "session", baseUrl: env.SHOTGRID_BASE_URL, sessionToken: "test-only" };
  await assert.rejects(ops.get("authConnect").preview(login), /设置 → 扩展 → ShotGrid/);
  await run("authConnect", login);
  const old = await request();
  await run("authConnect", { ...login, sessionToken: "test-changed" });
  assert.equal((await run("create", old)).outcome, "rejected");
  assert.equal(writes, 0);
  const last = await request();
  assert.equal((await run("create", last)).outcome, "unknown");
  assert.equal((await run("create", last)).outcome, "rejected");
  assert.equal(writes, 1);
});

it("checks operation, target, value and mode against CLI diff before approval", async () => {
  const env = { SHOTGRID_BASE_URL: "https://fixture.example", SHOTGRID_READ_ONLY: "yes" };
  const target = { type: "Task", id: 4 };
  const change = { field: "content", operation: "set", observed: "old", proposed: "new" };
  const plan = { dryRun: true, diff: true, target, action: "update", changes: [change] };
  let current;
  const { ops, parse } = setup(async (args) => {
    assert.ok(args.includes("-n") && args.includes("--diff"));
    return ok(current);
  }, env);
  const op = ops.get("update");
  const input = parse("update", { entity: "Task", id: 4, data: { content: "new" } }).data;
  for (const extra of [
    { target: { ...target, id: 5 } },
    { action: "delete" },
    { changes: [] },
    { changes: [{ ...change, proposed: "other" }] },
    { changes: [{ ...change, operation: "remove" }] },
  ]) {
    current = { ...plan, ...extra };
    await assert.rejects(op.preview(input));
  }
  current = plan;
  await op.preview(input);
  assert.equal((await op.execute(input)).outcome, "rejected");
  assert.equal(parse("delete", { ...input }).success, false);
  assert.equal(parse("update", { ...input, data: { id: 8 } }).success, false);
  assert.equal(
    parse("update", { ...input, multiEntityUpdateModes: { content: "remove" } }).success,
    false,
  );
});
