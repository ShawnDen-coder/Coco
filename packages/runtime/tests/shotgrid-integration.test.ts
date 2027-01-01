import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { capabilityCatalog } from "../src/bridge/capabilities.js";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "../src/bridge/plugin-tools.js";
import {
  createPersistentApprovalStore,
  type PersistentApprovalRecord,
} from "../src/domain/approvals.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { createOperationRegistry } from "../src/domain/operations.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { createPluginHost } from "../src/domain/plugin-loader.js";
import { openDomainDb } from "../src/domain/storage/db.js";

it("routes ShotGrid writes only through a prepared approval, rechecks drift and never retries ambiguous writes", async () => {
  const root = join(import.meta.dirname, "../../plugin-shotgrid/dist");
  const { createShotGridServerFacet } = await import(pathToFileURL(join(root, "server.js")).href);
  const operations = createOperationRegistry();
  const host = createPluginHost({ operations });
  const env = { SHOTGRID_BASE_URL: "https://fixture.example" };
  const target = { type: "Task", id: 7 };
  let state = "waiting";
  const writes: string[] = [];
  const success = (data: unknown) => ({
    exitCode: 0,
    stdout: JSON.stringify({ ok: true, data, meta: { outcome: "confirmed" } }),
    stderr: "",
  });
  const runCli = async (args: string[], opts: { stdin: string }) => {
    const action = args[0];
    if (action === "get") return success(target);
    const request = JSON.parse(opts.stdin);
    expect(request.id).toBe(7);
    if (args.includes("-n")) {
      expect(args.includes("--diff")).toBe(action !== "delete");
      const changes =
        action === "update"
          ? [{ field: "sg_status_list", operation: "set", observed: state, proposed: "ip" }]
          : [{ field: "retired", operation: "set", observed: true, proposed: false }];
      return success({ action, target, dryRun: true, diff: action !== "delete", changes });
    }
    expect(args).toContain("-y");
    if (!action) throw Error("Missing action");
    writes.push(action);
    if (action === "update")
      return {
        exitCode: 7,
        stdout: "",
        stderr: JSON.stringify({
          error: { code: "WRITE_OUTCOME_UNKNOWN", message: "offline fixture" },
        }),
      };
    return success({ ...target, retired: action === "delete", changed: true });
  };
  host.activate(
    host.loadManifestFromDir(root, { allowReserved: true }),
    createShotGridServerFacet({ env, runCli }),
    { allowReserved: true },
  );
  const catalog = capabilityCatalog(
    { pluginHost: host, operations, skills: [], mcp: [] },
    "按项目分组汇总",
  );
  expect(catalog.search().matches.some((m) => m.id === "studio.shotgrid.summarize")).toBe(true);
  expect(
    buildReadOnlyPluginTools(operations, host, { maxDirectReadTools: 100 }).map((t) => t.label),
  ).not.toContain("studio.shotgrid.update");
  const db = await openDomainDb({ dbPath: ":memory:" });
  try {
    const approvals = createPersistentApprovalStore(db);
    const confirm = vi.fn((_record: PersistentApprovalRecord) => false);
    const uiBridge = createHeadlessUiBridge({
      approvals,
      defaultTimeoutMs: 3000,
      onApprovalCreated(record) {
        const approved = confirm(record);
        approvals.resolve({
          approvalId: record.approvalId,
          targetScope: record.targetScope,
          actor: localPrincipal(),
          decision: approved ? "approve" : "deny",
        });
        uiBridge.notifySettled(record.approvalId, approved);
      },
    });
    const cli = buildCliMetaTools(operations, host, {
      approvals,
      changesets: createChangeSetEngine(db, { approvals }),
      uiBridge,
    }).find((t) => t.name === "cli_call");
    if (!cli) throw Error("missing cli_call");
    const input = { entity: "Task", id: 7 };
    const update = { ...input, data: { sg_status_list: "ip" } };
    const call = async (action: string) => {
      const out = await cli.execute(
        "call",
        { operationId: `studio.shotgrid.${action}`, params: action === "update" ? update : input },
        undefined,
        undefined,
        {} as never,
      );
      return out.details;
    };
    expect(
      await operations.execute("studio.shotgrid.update", update, {
        principal: localPrincipal(),
        scope: "plugin:studio.shotgrid",
      }),
    ).toMatchObject({ outcome: "rejected" });
    expect(await call("update")).toMatchObject({ outcome: "rejected" });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        riskLevel: "prod_write",
        serverComputedDiff: [
          expect.objectContaining({
            targetUri: "shotgrid:fixture.example:Task/7",
            before: "waiting",
            after: "ip",
          }),
        ],
      }),
    );
    confirm.mockImplementationOnce(() => {
      state = "drifted";
      return true;
    });
    expect(await call("update")).toMatchObject({ outcome: "rejected" });
    confirm.mockImplementationOnce(() => {
      env.SHOTGRID_BASE_URL = "https://changed.example";
      return true;
    });
    expect(await call("delete")).toMatchObject({ outcome: "rejected" });
    expect(writes).toEqual([]);
    confirm.mockReturnValue(true);
    expect(await call("update")).toMatchObject({
      outcome: "unknown",
      recoveryHint: expect.stringContaining("只读"),
    });
    expect(await call("delete")).toMatchObject({ outcome: "confirmed" });
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ riskLevel: "destructive" }));
    expect(await call("revive")).toMatchObject({ outcome: "confirmed" });
    expect(writes).toEqual(["update", "delete", "revive"]);
  } finally {
    db.close();
  }
});
