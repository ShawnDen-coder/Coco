import assert from "node:assert/strict";
import { it } from "node:test";
import { createShotGridServerFacet } from "../server.js";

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
