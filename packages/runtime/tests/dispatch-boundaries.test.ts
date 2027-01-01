import { createRouterClient } from "@orpc/server";
import { afterEach, expect, it, vi } from "vitest";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { invokeGuardedOperation } from "../src/domain/operation-tools.js";
import { createOperationRegistry, type StepExecutionResult } from "../src/domain/operations.js";
import { createHeadlessUiBridge } from "../src/domain/pi-ui-bridge.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { appRouter, type RpcContext } from "../src/rpc/router.js";

const actor = localPrincipal(),
  scope = "plugin:demo.test",
  operationId = "demo.write";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});
async function setup() {
  const db = await openDomainDb({ dbPath: ":memory:" });
  cleanups.push(() => db.close());
  let time = Date.now();
  const now = () => time;
  const approvals = createPersistentApprovalStore(db, { now });
  const changesets = createChangeSetEngine(db, { approvals, now });
  const operations = createOperationRegistry();
  const execute = vi.fn(
    async (): Promise<StepExecutionResult> => ({ outcome: "confirmed" as const, data: { id: 7 } }),
  );
  const preview = vi.fn(async () => ({
    targetUris: ["demo:test:item/1" as const],
    affectedRows: 1,
    preimageHash: "base",
    diffs: [],
  }));
  operations.register(
    {
      operationId,
      description: "fixture",
      system: "demo",
      declaredRiskLevel: "prod_write",
      hasWrites: true,
      inputSchema: { safeParse: (data) => ({ success: true, data }) },
      preview,
      execute,
    },
    { ownerId: "demo.test" },
  );
  return {
    db,
    changesets,
    approvals,
    operations,
    execute,
    preview,
    expire: () => {
      time += 1000;
    },
  };
}

it.each(["expiry", "revocation", "conflict"])(
  "stops before dispatch on %s including independent steps",
  async (mode) => {
    const { changesets, approvals, expire } = await setup();
    const draft = changesets.createDraft({
      operationId,
      requesterActorId: actor.actorId,
      targetScope: scope,
      steps: ["a", "b"].map((stepId) => ({
        stepId,
        operationId,
        targetUri: `demo:test:item/${stepId}` as const,
        expectedPreimageHash: "base",
        args: { stepId },
      })),
    });
    const { approvalId } = approvals.create({
      kind: "operation",
      requesterActorId: actor.actorId,
      changesetId: draft.changesetId,
      canonicalArgsHash: "fixture",
      targetScope: scope,
      riskLevel: "prod_write",
      ttlMs: 500,
    });
    approvals.resolve({ approvalId, actor, targetScope: scope, decision: "approve" });
    const runStep = vi.fn(async () => ({ outcome: "confirmed" as const }));
    const result = await changesets.execute({
      actor,
      approvalId,
      changesetId: draft.changesetId,
      runStep,
      readPreimage: async (s) => {
        if (mode === "expiry") expire();
        if (mode === "revocation") approvals.markSuperseded(approvalId, "cancel");
        return mode === "conflict" && s.stepId === "a" ? "changed" : "base";
      },
    });
    expect(runStep).not.toHaveBeenCalled();
    expect(result.steps.map((s) => s.outcome)).toEqual(["rejected", "not_attempted"]);
    expect(result.status).toBe("partial_failed");
  },
);

function decidingBridge(
  approvals: ReturnType<typeof createPersistentApprovalStore>,
  decision: "approve" | "deny" = "approve",
) {
  const uiBridge = createHeadlessUiBridge({
    approvals,
    defaultTimeoutMs: 3000,
    onApprovalCreated: (r) => {
      approvals.resolve({ approvalId: r.approvalId, targetScope: scope, actor, decision });
      uiBridge.notifySettled(r.approvalId, decision === "approve");
    },
  });
  return uiBridge;
}
it.each(["no engine", "boolean only", "missing id", "different session", "different target"])(
  "blocks untracked writes: %s",
  async (mode) => {
    const { approvals, operations, changesets, execute } = await setup();
    const uiBridge = decidingBridge(approvals);
    if (mode === "boolean only") uiBridge.confirmWithId = undefined;
    if (mode === "missing id") uiBridge.confirmWithId = async () => ({ approved: true });
    const confirm = uiBridge.confirmWithId;
    if (confirm && mode === "different session")
      uiBridge.confirmWithId = (req) => confirm({ ...req, sessionId: "another" });
    if (confirm && mode === "different target")
      uiBridge.confirmWithId = (req) => confirm({ ...req, entityUris: [] });
    const result = await invokeGuardedOperation({
      operations,
      approvals,
      changesets: mode === "no engine" ? undefined : changesets,
      uiBridge,
      principal: actor,
      scope,
      operationId,
      rawInput: {},
    });
    expect(execute).not.toHaveBeenCalled();
    expect(result.outcome).toBe("rejected");
  },
);

it.each(["deny", "timeout", "preflight", "rejected"] as const)(
  "allows a newly approved attempt after %s without replaying prior work",
  async (mode) => {
    const { operations, approvals, changesets, execute, preview, db } = await setup();
    let uiBridge =
      mode === "timeout"
        ? createHeadlessUiBridge({ approvals, defaultTimeoutMs: 10, onApprovalCreated: () => {} })
        : decidingBridge(approvals, mode === "deny" ? "deny" : "approve");
    if (mode === "preflight") {
      const original = preview.getMockImplementation();
      if (!original) throw Error("Missing preview");
      preview.mockImplementationOnce(original).mockRejectedValueOnce(Error("offline"));
    }
    if (mode === "rejected") execute.mockResolvedValueOnce({ outcome: "rejected" });
    function client(engine: typeof changesets) {
      return createRouterClient(appRouter, {
        context: {
          operations,
          approvals,
          changesets: engine,
          principal: actor,
          pluginHost: { ownsOperation: () => true },
          bridge: {
            assertSessionAccess: () => {},
            pluginApprovalContext: () => ({ sessionId: "s", uiBridge }),
          },
        } as unknown as RpcContext,
      }).plugin;
    }
    const call = {
      pluginName: "demo.test",
      operationId,
      entry: { sessionId: "s", viewId: "create", sourceHash: "b".repeat(64) },
    };
    expect((await client(changesets).invokeOperation(call)).outcome).toBe("rejected");
    const rpc = client(createChangeSetEngine(db, { approvals }));
    expect(await rpc.submissionStatus(call)).toBe(
      mode === "preflight" ? "not_attempted" : mode === "rejected" ? "rejected" : null,
    );
    const attempts = mode === "rejected" ? 1 : 0;
    expect(execute).toHaveBeenCalledTimes(attempts);
    uiBridge = decidingBridge(approvals);
    expect((await rpc.invokeOperation({ ...call, input: { revision: 2 } })).outcome).toBe(
      "confirmed",
    );
    await expect(rpc.invokeOperation(call)).rejects.toThrow(/execution record/);
    expect(approvals.list()).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(attempts + 1);
    expect(await client(changesets).submissionStatus(call)).toBe("confirmed");
  },
);
it.each(["confirmed", "unknown"] as const)(
  "preserves %s across view remount and engine recreation",
  async (outcome) => {
    const { operations, approvals, changesets, execute, db } = await setup();
    const uiBridge = decidingBridge(approvals);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const confirm = uiBridge.confirmWithId;
    if (!confirm) throw Error("Expected approval bridge");
    uiBridge.confirmWithId = async (request) => {
      await gate;
      return confirm(request);
    };
    if (outcome === "unknown") execute.mockRejectedValueOnce(Error("disconnected"));
    function client(engine: typeof changesets) {
      return createRouterClient(appRouter, {
        context: {
          operations,
          approvals,
          changesets: engine,
          principal: actor,
          pluginHost: { ownsOperation: () => true },
          bridge: {
            assertSessionAccess: () => {},
            pluginApprovalContext: () => ({ sessionId: "s", uiBridge }),
          },
        } as unknown as RpcContext,
      }).plugin;
    }
    const rpc = client(changesets);
    const call = {
      pluginName: "demo.test",
      operationId,
      entry: { sessionId: "s", viewId: "create", sourceHash: "a".repeat(64) },
    };
    await expect(
      rpc.invokeOperation({ ...call, entry: { ...call.entry, sessionId: "other" } }),
    ).rejects.toThrow();
    expect(await rpc.submissionStatus(call)).toBeNull();
    const pending = rpc.invokeOperation(call);
    await vi.waitFor(async () => expect(await rpc.submissionStatus(call)).toBe("pending"));
    await expect(rpc.invokeOperation(call)).rejects.toThrow();
    release();
    await pending;
    const reopened = client(createChangeSetEngine(db, { approvals }));
    expect(await reopened.submissionStatus(call)).toBe(outcome);
    await expect(reopened.invokeOperation(call)).rejects.toThrow();
    expect(
      await reopened.submissionStatus({ ...call, entry: { ...call.entry, viewId: "different" } }),
    ).toBeNull();
    expect(execute).toHaveBeenCalledOnce();
    expect(approvals.list()).toHaveLength(1);
  },
);

it.each(["approve", "deny"] as const)(
  "requires a separate decision for plugin RPC: %s",
  async (decision) => {
    const { approvals, operations, changesets, execute, preview } = await setup();
    const uiBridge = decidingBridge(approvals, decision);
    const rpc = createRouterClient(appRouter, {
      context: {
        operations,
        changesets,
        approvals,
        principal: actor,
        pluginHost: { ownsOperation: () => true },
        bridge: { pluginApprovalContext: () => ({ sessionId: "s", uiBridge }) },
      } as unknown as RpcContext,
    });
    const result = await rpc.plugin.invokeOperation({
      pluginName: "demo.test",
      operationId,
      input: {},
    });
    expect(preview).toHaveBeenCalledTimes(decision === "approve" ? 2 : 1);
    expect(approvals.list()).toHaveLength(1);
    expect(execute).toHaveBeenCalledTimes(decision === "approve" ? 1 : 0);
    if (decision === "approve") {
      expect(result).toMatchObject({ outcome: "confirmed", data: { id: 7 } });
      expect(changesets.list()[0]?.status).toBe("completed");
    } else expect(result.outcome).toBe("rejected");
  },
);
it.each(["grant", "target", "rows", "mutated target"])(
  "rejects a changed %s after the last asynchronous preview",
  async (mode) => {
    const { approvals, operations, changesets, execute, preview } = await setup();
    const grants = {
      evaluate: vi
        .fn()
        .mockReturnValueOnce({ allowed: true })
        .mockReturnValue({ allowed: mode !== "grant" }),
    };
    const before = await preview();
    preview.mockResolvedValueOnce(before).mockImplementation(async () => {
      if (mode === "mutated target") before.targetUris.length = 0;
      return {
        ...before,
        affectedRows: mode === "rows" ? 2 : 1,
        targetUris: mode === "target" ? [] : before.targetUris,
      };
    });
    const result = await invokeGuardedOperation({
      operations,
      approvals,
      changesets,
      operationId,
      rawInput: {},
      scope,
      grants: grants as never,
      principal: {
        kind: "scheduler",
        actorId: "worker",
        ownerActorId: actor.actorId,
        grantId: "g",
        scopes: [],
      },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(result.outcome).toBe("rejected");
  },
);
it("does not lose confirmed writes when snapshot storage fails", async () => {
  const { approvals, operations, changesets, execute } = await setup();
  const result = await invokeGuardedOperation({
    operations,
    changesets,
    approvals,
    principal: actor,
    scope,
    operationId,
    rawInput: {},
    uiBridge: decidingBridge(approvals),
    dataSnapshots: {
      put() {
        throw Error("full");
      },
    } as never,
  });
  expect(result.outcome).toBe("confirmed");
  expect(result.dataRef).toBeUndefined();
  expect(execute).toHaveBeenCalledTimes(1);
});
