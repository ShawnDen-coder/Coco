import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRouterClient } from "@orpc/server";
import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "../src/bridge/plugin-tools.js";
import { loadAndStripEnv } from "../src/config.js";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { createContextReceiptStore } from "../src/domain/context-receipts.js";
import { createDataSnapshotStore } from "../src/domain/data-snapshots.js";
import { createOperationRegistry, type OperationDefinition } from "../src/domain/operations.js";
import { createPluginHost, type ServerPluginFacet } from "../src/domain/plugin-loader.js";
import { parseResource, proposalValues, validValue } from "../src/domain/resource-contract.js";
import { createResourceRuntime } from "../src/domain/resources.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { createUiActionRegistry } from "../src/domain/ui-actions.js";
import { appRouter, type RpcContext } from "../src/rpc/router.js";
import { createCocoRuntime } from "../src/runtime.js";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const owner = "example.items";
const manifest = { name: owner, version: "1.0.0", title: "Items", description: "Example" };
const session = { sessionId: "session" };
const listId = `${owner}.list`;
const writeId = `${owner}.reschedule`;
const day = (d: number) => `2027-06-${d}`;
const candidate = (target: string, d: number) => ({
  target,
  actionKey: "reschedule",
  input: { dueDate: day(d) },
});
const record = (id: string, d: number) => ({
  id,
  title: "Same",
  dueDate: day(d),
  other: "not projected",
});

async function harness(
  dir = mkdtempSync(join(tmpdir(), "coco-resource-")),
  risk: "prod_write" | "draft_write" = "prod_write",
) {
  const db = await openDomainDb({ dbPath: join(dir, "state.sqlite") });
  let closed = false;
  const close = () => {
    if (!closed) db.close();
    closed = true;
  };
  onTestFinished(() => {
    close();
    rmSync(dir, { force: true, recursive: true });
  });
  const principal = localPrincipal();
  const operations = createOperationRegistry();
  const approvals = createPersistentApprovalStore(db);
  const receipts = createContextReceiptStore(db);
  const changesets = createChangeSetEngine(db, { approvals });
  let now = Date.now();
  const dataSnapshots = createDataSnapshotStore(db, {
    snapshotsDir: join(dir, "snapshots"),
    now: () => now,
  });
  const deps = { operations, approvals, receipts, changesets, dataSnapshots, now: () => now };
  const uiActions = createUiActionRegistry(db, deps);
  const resources = createResourceRuntime(db, deps);
  const host = createPluginHost({ operations, resources });
  const rows = [record("7", 12), record("23", 16), record("42", 18)];
  const controls = {
    revision: 1,
    connection: "demo",
    reads: 0,
    previews: 0,
    writes: 0,
    beforeRead: async () => {},
    beforePreview: async () => {},
    beforeWrite: async () => {},
    afterWrite: async () => {},
    beforeList: async () => {},
    redirect: false,
    readError: false,
    wrongPreview: false,
    unknown: false,
  };
  const write: OperationDefinition<{ listId: string; id: string; dueDate: string }> = {
    operationId: writeId,
    description: "Reschedule",
    system: owner,
    hasWrites: true,
    declaredRiskLevel: risk,
    inputSchema: z.strictObject({
      listId: z.literal("june"),
      id: z.string(),
      dueDate: z.iso.date(),
    }),
    preview: async (args) => {
      controls.previews++;
      await controls.beforePreview();
      const targetUri = `items:june:Item/${controls.wrongPreview ? "wrong" : args.id}` as const;
      const before = rows.find((r) => r.id === args.id)?.dueDate;
      return {
        targetUris: [targetUri],
        affectedRows: 1,
        preimageHash: `version:${before}`,
        diffs: [{ field: "dueDate", targetUri, before, after: args.dueDate }],
      };
    },
    execute: async (args) => {
      controls.writes++;
      await controls.beforeWrite();
      if (controls.unknown) throw new Error("private adapter error");
      const row = rows.find((r) => r.id === args.id);
      if (!row) return { outcome: "rejected" };
      row.dueDate = args.dueDate;
      await controls.afterWrite();
      return {
        outcome: "confirmed",
        data: { private: "never persist" },
        details: { summary: "never persist" },
      };
    },
  };
  const read = {
    system: owner,
    declaredRiskLevel: "read" as const,
    hasWrites: false,
    description: "Read",
    preview: async () => ({ targetUris: [], affectedRows: 0, preimageHash: "", diffs: [] }),
  };
  const facet: ServerPluginFacet = {
    ...manifest,
    declare(b) {
      b.resource?.({
        version: 1,
        key: "item",
        label: "Items",
        titleField: "title",
        fields: {
          title: { label: "Title", type: "text" },
          dueDate: { label: "Due", type: "date" },
        },
        binding: {
          system: "items",
          entityType: "Item",
          idField: "id",
          source: ({ principal }) => ({
            connectionRef: principal.actorId === "coco-agent" ? "demo" : controls.connection,
            scope: "june",
            connectionRevision: controls.revision,
          }),
        },
        queries: {
          list: { operationId: listId, rowsKey: "items" },
          get: { operationId: `${owner}.get`, prepareInput: (t) => ({ id: t.entityId }) },
        },
        proposalFields: ["title", "dueDate"],
        actions: {
          reschedule: {
            label: "Reschedule",
            inputs: ["dueDate"],
            operation: write,
            validate: (values) => values.dueDate !== day(28),
            prepareInput: ({ entityId, scope }, { dueDate }) => ({
              id: entityId,
              listId: scope,
              dueDate,
            }),
          },
        },
      });
      b.operation({
        ...read,
        operationId: listId,
        inputSchema: z.strictObject({}),
        execute: async () => {
          await controls.beforeList();
          return { outcome: "confirmed", data: { items: structuredClone(rows) } };
        },
      });
      b.operation({
        ...read,
        operationId: `${owner}.get`,
        inputSchema: z.strictObject({ id: z.string() }),
        execute: async (args) => {
          controls.reads++;
          await controls.beforeRead();
          if (controls.readError) return { outcome: "rejected" };
          return {
            outcome: "confirmed",
            data: structuredClone(rows.find((r) => r.id === (controls.redirect ? "23" : args.id))),
          };
        },
      });
    },
  };
  host.activate(manifest, facet);
  const context = {
    ...deps,
    principal,
    resources,
    pluginHost: host,
    uiActions,
    bridge: {
      assertSessionAccess(id: string) {
        if (!["session", "s2"].includes(id)) throw Error("Access denied");
      },
      notifyPersistentApprovalSettled() {},
    },
  } as unknown as RpcContext;
  const rpc = createRouterClient(appRouter, { context });
  const api = rpc.resources;
  const tools = { ...session, dataSnapshots, resources: resources.catalog };
  const direct = buildReadOnlyPluginTools(operations, host, tools).find((t) => t.label === listId);
  const cli = buildCliMetaTools(operations, host, tools).find((t) => t.name === "cli_call");
  const query = async () => api.query({ ...session, operationId: listId, params: {} });
  const open = async (ref?: string) => {
    const dataRef = ref ?? (await query()).dataRef;
    const page = await api.readPage({ ...session, dataRef });
    const pageRef = page.pageRef ?? "";
    const state = await api.open({ ...session, dataRef, pageRef });
    const work = { ...session, workspaceRef: state.workspaceRef };
    const [a, b, c] = state.rows.map((row) => row.rowRef) as [string, string, string];
    const edit = (d: number, expectedRevision = 0, rowRef = a) =>
      api.edit({
        ...work,
        rowRef,
        actionKey: "reschedule",
        expectedRevision,
        input: { dueDate: day(d) },
      });
    const preview = (expectedRevision = 1) => api.preview({ ...work, rowRef: a, expectedRevision });
    const propose = (rowRefs = [a, b, c]) =>
      api.requestProposal({
        ...work,
        rowRefs,
        fields: ["title", "dueDate"],
        instruction: "Move dates",
      });
    return { page, work, a, b, c, edit, preview, propose };
  };
  const approve = async (actionId: string) => {
    const state = await api.status({ ...session, actionId });
    const approvalId = String(state.approvalId);
    const approval = approvals.get(approvalId);
    await rpc.approval.resolve({
      approvalId,
      targetScope: approval?.targetScope ?? "",
      decision: "approve",
    });
    return { ...session, actionId, approvalId };
  };
  return {
    api,
    rpc,
    dir,
    close,
    open,
    approve,
    controls,
    rows,
    resources,
    operations,
    approvals,
    changesets,
    uiActions,
    receipts,
    host,
    facet,
    query,
    direct,
    cli,
    principal,
    dataSnapshots,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("Resource protocol through the runtime router", () => {
  it("keeps legacy envelopes unchanged; display-only resources cannot open drafts", async () => {
    const h = await harness();
    const notes = { ...manifest, name: "sample.notes" };
    h.host.activate(notes, {
      ...notes,
      declare(builder) {
        builder.operation({
          operationId: "notes.list",
          system: "notes",
          description: "Notes",
          hasWrites: false,
          declaredRiskLevel: "read",
          inputSchema: z.object({}),
          preview: async () => ({ targetUris: [], preimageHash: "", affectedRows: 0, diffs: [] }),
          execute: async () => ({ outcome: "confirmed", data: { notes: h.rows } }),
        });
        builder.resource?.({
          version: 1,
          key: "note",
          label: "Notes",
          titleField: "title",
          fields: { title: { type: "text", label: "Note" } },
          queries: { list: { operationId: "notes.list", rowsKey: "notes" } },
        });
      },
    });
    const { dataRef } = await h.api.query({ ...session, operationId: "notes.list", params: {} });
    expect(h.dataSnapshots.readPage(dataRef).data).toEqual({ notes: h.rows });
    expect(await h.api.readPage({ ...session, dataRef, offset: 1, limit: 1 })).toMatchObject({
      pageRef: undefined,
      totalRows: 3,
      hasMore: true,
      rows: [{ values: { title: "Same" } }],
    });
    expect(h.operations.get(writeId)).toBeUndefined();
    expect(JSON.stringify(await h.api.list(session))).not.toContain("connectionRef");
    await expect(
      h.rpc.action.runUi({ ...session, actionType: writeId, actionId: "fake" }),
    ).rejects.toThrow();
    await expect(h.api.query({ ...session, operationId: writeId, params: {} })).rejects.toThrow();
  });
  it("attaches only actual direct and cli_call lists, rejects stale pages, guessed ids and cross-session refs", async () => {
    const h = await harness();
    for (const [tool, params] of [
      [h.direct, {}],
      [h.cli, { operationId: listId, params: {} }],
    ] as const) {
      if (!tool) throw Error("missing read tool");
      const response = await tool.execute("call", params, undefined, undefined, {} as never);
      const { dataRef } = response.details as { dataRef: string };
      const page = await h.api.readPage({ ...session, dataRef, limit: 1 });
      expect(page.rows[0]?.values).toEqual({ title: "Same", dueDate: day(12) });
      await expect(h.api.readPage({ sessionId: "s2", dataRef })).rejects.toThrow();
      await h.api.readPage({ ...session, dataRef, offset: 1, limit: 1 });
      await expect(
        h.api.open({ ...session, dataRef, pageRef: String(page.pageRef) }),
      ).rejects.toThrow();
      const { work, edit } = await h.open(dataRef);
      await expect(edit(14, 0, "7")).rejects.toThrow();
      await expect(h.api.read({ ...work, sessionId: "s2" })).rejects.toThrow();
    }
    const forged = h.dataSnapshots.put({ ...session, data: h.rows });
    await expect(h.api.readPage({ ...session, dataRef: forged.dataRef })).rejects.toThrow();
    h.rows.push(record("7", 15));
    const { page } = await h.open();
    expect(page.rows[0]).not.toHaveProperty("rowRef");
    expect(page.rows[3]).not.toHaveProperty("rowRef");
  });
  it("rolls back invalid declarations, invalidates late reads on activation change", async () => {
    const h = await harness();
    const gate = signal(),
      entered = signal();
    h.controls.beforeList = () => {
      entered.resolve();
      return gate.promise;
    };
    const pending = h.query();
    await entered.promise;
    h.host.registerLoaded(manifest, h.facet);
    gate.resolve();
    await expect(pending).rejects.toThrow();
    expect(() =>
      h.host.registerLoaded(manifest, {
        ...h.facet,
        declare(b) {
          h.facet.declare(b);
          b.operation({ operationId: writeId } as OperationDefinition);
        },
      }),
    ).toThrow(/private/);
    expect(h.operations.get(writeId)).toBeUndefined();
    expect(await h.api.list(session)).toHaveLength(1);
    const { work } = await h.open();
    h.host.setEnabled(owner, false);
    await expect(h.api.read(work)).rejects.toThrow();
  });
  it("uses raw field semantics and never guesses conversions", () => {
    const label = "field";
    expect(validValue({ type: "duration", label, minutesPerWorkday: 480 }, 7200)).toBe(true);
    expect(validValue({ type: "duration", label }, -1)).toBe(false);
    expect(validValue({ type: "date", label }, "2027-02-29")).toBe(false);
    expect(validValue({ type: "date", label }, "2028-02-29")).toBe(true);
    expect(validValue({ type: "number", label }, Infinity)).toBe(false);
    expect(validValue({ type: "boolean", label }, "false")).toBe(false);
    expect(
      validValue({ type: "enum", label, options: [{ value: "open", label: "Open" }] }, "Open"),
    ).toBe(false);
    expect(validValue({ type: "text", label, nullable: true }, null)).toBe(true);
    expect(validValue({ type: "text", label }, null)).toBe(false);
    expect(
      validValue({ type: "person", label }, { id: "1", label, avatarUrl: "https://example.test" }),
    ).toBe(false);
    expect(
      validValue({ type: "reference", label, resourceKey: "item", multiple: true }, [
        { id: "1", label },
      ]),
    ).toBe(true);
  });
});

describe("Working draft and proposal versions", () => {
  it("freezes aliases, rejects malformed suggestions atomically, accepts only reviewed groups and undoes one unit", async () => {
    const h = await harness();
    const { api } = h;
    const { work, a, b, c, edit, propose } = await h.open();
    await edit(14);
    const request = await propose();
    const p = {
      ...work,
      proposalId: request.proposalId,
      proposalRevision: request.proposalRevision,
    };
    expect(request.projection.records[0]).toEqual({
      target: "r1",
      values: { title: "Same", dueDate: day(14) },
    });
    expect(JSON.stringify(request.projection)).not.toContain(a);
    await edit(17, 1);
    for (const item of [
      candidate("r4", 20),
      candidate("r2", 28),
      { ...candidate("r2", 24), input: { dueDate: day(24), id: "7" } },
      { ...candidate("r2", 24), operationId: writeId },
    ]) {
      await expect(
        api.receiveProposal({ ...p, items: [candidate("r1", 16), item] }),
      ).rejects.toThrow();
    }
    const review = await api.receiveProposal({
      ...p,
      items: [candidate("r1", 16), candidate("r2", 19), candidate("r3", 22)],
    });
    expect(review.map((i) => i.status)).toEqual(["conflict", "ready", "ready"]);
    const items = review.map((i) => ({ itemId: i.itemId, expectedRevision: i.currentRevision }));
    const result = await api.accept({ ...p, items: items.slice(0, 2) });
    expect(result.accepted).toHaveLength(1);
    expect(result.conflicts).toHaveLength(1);
    expect(result.workspace.rows.map((r) => r.values.dueDate)).toEqual([day(17), day(19), day(18)]);
    expect((await api.accept({ ...p, items: items.slice(0, 2) })).accepted).toHaveLength(0);
    const undo = await api.undo({ ...work, expectedRevision: result.workspace.revision });
    expect(undo.rows.map((r) => r.values.dueDate)).toEqual([day(17), day(16), day(18)]);
    await expect(
      api.redo({ ...work, expectedRevision: result.workspace.revision }),
    ).rejects.toThrow();
    const redo = await api.redo({ ...work, expectedRevision: undo.revision });
    expect(redo.rows.map((r) => r.values.dueDate)).toEqual([day(17), day(19), day(18)]);
    expect((await api.detail({ ...work, rowRef: b })).values.dueDate).toBe(day(19));
    expect((await api.detail({ ...work, rowRef: c })).values.dueDate).toBe(day(18));
    expect(h.controls.writes).toBe(0);
    expect(h.controls.previews).toBe(0);
  });
  it("does not revive proposals after cancel, replacement or ABA edits", async () => {
    const h = await harness();
    const { work, a, propose, edit } = await h.open();
    const start = async () => {
      const { proposalId, proposalRevision } = await propose([a]);
      return { ...work, proposalId, proposalRevision };
    };
    const first = await start(),
      next = await start();
    await expect(h.api.receiveProposal({ ...first, items: [candidate("r1", 17)] })).rejects.toThrow(
      /STALE_PROPOSAL/,
    );
    await h.api.dismiss(next);
    await expect(
      h.api.receiveProposal({ ...next, items: [candidate("r1", 17)] }),
    ).rejects.toThrow();
    const final = await start();
    await edit(13);
    await edit(12, 1);
    const view = await h.api.receiveProposal({ ...final, items: [candidate("r1", 17)] });
    expect(view[0]?.status).toBe("conflict");
    await expect(propose([a, a])).rejects.toThrow();
    await expect(propose([])).rejects.toThrow();
    await expect(edit(28, 2)).rejects.toThrow();
  });
  it("rejects stale edits across awaits and one-time handoff cannot expand a selection", async () => {
    const h = await harness();
    const { work, b, edit } = await h.open();
    const results = await Promise.allSettled([edit(13), edit(14)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const ref = await h.api.handoff({ ...work, rowRefs: [b], viewId: "detail" });
    const take = (view: string) =>
      h.resources.takeContext({ ...session, actor: h.principal }, ref.contextRef, owner, view);
    await expect(take("other")).rejects.toThrow();
    expect((await take("detail")).records).toEqual([{ title: "Same", dueDate: day(16) }]);
    await expect(take("detail")).rejects.toThrow();
    await h.api.discard(work);
    await expect(h.api.read(work)).rejects.toThrow();
  });
  it("rotates receipts when the same entity changes while a turn is consuming them", async () => {
    const h = await harness();
    const receipt = {
      ...session,
      entityUris: ["items:june:Item/7"],
      outcome: "applied" as const,
      summary: "changed",
    };
    const old = h.receipts.record({ ...receipt, actionId: "before" });
    h.receipts.record({ ...receipt, actionId: "after" });
    expect(h.receipts.markConsumed(old.map((r) => r.receiptId))).toBe(0);
    expect(h.receipts.listPending(session.sessionId).map((r) => r.actionId)).toEqual(["after"]);
  });
});

describe("Bound, individually confirmed execution", () => {
  it("previews without writes, requires exact approval and leaves edits made during dispatch intact", async () => {
    const h = await harness();
    const { api, controls } = h;
    const { work, edit, b, preview, page } = await h.open();
    await edit(17);
    await edit(21, 0, b);
    const { previewRef } = await preview();
    expect(controls.writes).toBe(0);
    const action = { ...session, actionId: previewRef };
    const first = await api.submit({ ...session, previewRef });
    expect(first.status).toBe("needs_approval");
    expect(controls.writes).toBe(0);
    await expect(api.resume({ ...action, approvalId: "wrong" })).rejects.toThrow();
    await expect(
      h.rpc.action.runUi({ ...action, actionType: writeId, approvalId: String(first.approvalId) }),
    ).rejects.toThrow();
    const approval = await h.approve(previewRef);
    const gate = signal(),
      entered = signal();
    controls.beforeWrite = () => {
      entered.resolve();
      return gate.promise;
    };
    const running = api.resume(approval);
    await entered.promise;
    try {
      const replay = await api.resume(approval);
      expect(replay.status).toBe("in_flight");
      await edit(19, 1);
      const second = await preview(3);
      await expect(api.submit({ ...session, previewRef: second.previewRef })).rejects.toThrow(
        /pending/,
      );
    } finally {
      gate.resolve();
    }
    const result = await running;
    expect(result).toMatchObject({ status: "applied", refresh: "updated" });
    expect(h.rows[0]?.dueDate).toBe(day(17));
    expect((await api.read(work)).rows.map((r) => r.values.dueDate)).toEqual([
      day(19),
      day(21),
      day(18),
    ]);
    const after = await api.read(work);
    const undone = await api.undo({ ...work, expectedRevision: after.revision });
    expect(undone.rows.map((r) => r.values.dueDate)).toEqual([day(17), day(21), day(18)]);
    expect(undone.rows[0]?.dirty).toBe(false);
    expect(
      (await api.readPage({ ...session, dataRef: page.dataRef })).rows[0]?.values.dueDate,
    ).toBe(day(12));
    expect((await api.submit({ ...session, previewRef })).status).toBe("applied");
    expect(h.uiActions.listStates("session")).toHaveLength(1);
    expect(
      JSON.stringify([h.uiActions.listStates("session"), h.receipts.listPending("session")]),
    ).not.toContain("never persist");
    expect(controls.writes).toBe(1);
  });
  it("checks the original observation before preview and again after approval even if the operation still reports success", async () => {
    const h = await harness();
    const { edit, preview } = await h.open();
    await edit(17);
    const row = h.rows[0];
    if (!row) throw Error("missing row");
    row.dueDate = day(14);
    await expect(preview()).rejects.toThrow(/SOURCE_CHANGED/);
    row.dueDate = day(12);
    h.controls.wrongPreview = true;
    await expect(preview()).rejects.toThrow();
    h.controls.wrongPreview = false;
    const { previewRef } = await preview();
    await h.api.submit({ ...session, previewRef });
    const resume = await h.approve(previewRef);
    row.dueDate = day(15);
    expect((await h.api.resume(resume)).status).toBe("conflict");
    expect(h.controls.writes).toBe(0);
    expect(h.approvals.get(resume.approvalId)?.status).toBe("superseded");
  });
  it("invalidates an approval when the draft is edited or the source changes", async () => {
    const h = await harness();
    const { work, edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    await h.api.submit({ ...session, previewRef });
    const resume = await h.approve(previewRef);
    await edit(16, 1);
    expect((await h.api.resume(resume)).status).toBe("conflict");
    h.controls.redirect = true;
    await expect(preview(2)).rejects.toThrow();
    h.controls.redirect = false;
    h.controls.connection = "different";
    await expect(h.api.read(work)).rejects.toThrow();
    h.controls.connection = "demo";
    h.controls.revision++;
    await expect(preview(2)).rejects.toThrow();
    expect(h.controls.writes).toBe(0);
  });
  it("compares the draft revision again after a delayed final preflight", async () => {
    const h = await harness(undefined, "draft_write");
    const { edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    expect(h.controls.writes).toBe(0);
    h.controls.beforePreview = async () => {
      if (h.controls.previews === 3) await edit(19, 1);
    };
    const result = await h.api.submit({ ...session, previewRef });
    expect(result.status).toBe("conflict");
    expect(h.controls.writes).toBe(0);
  });
  it("separates an applied write from a failed readback and never replays", async () => {
    const h = await harness(undefined, "draft_write");
    const { edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    h.controls.beforeWrite = async () => {
      h.controls.readError = true;
    };
    expect(await h.api.submit({ ...session, previewRef })).toMatchObject({
      status: "applied",
      refresh: "unavailable",
    });
    h.controls.readError = false;
    expect((await h.api.refresh({ ...session, actionId: previewRef })).refresh).toBe("updated");
    expect(h.controls.writes).toBe(1);
  });
  it("blocks a second dispatch even under a fresh workspace and after sqlite restart", async () => {
    const h = await harness(undefined, "draft_write");
    const { edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    h.controls.unknown = true;
    expect((await h.api.submit({ ...session, previewRef })).status).toBe("unknown");
    expect(h.controls.writes).toBe(1);
    expect(JSON.stringify(h.uiActions.listStates("session"))).not.toContain(
      "private adapter error",
    );
    h.close();
    const fresh = await harness(h.dir, "draft_write");
    fresh.changesets.recoverOnStartup();
    fresh.uiActions.recoverOnStartup();
    expect((await fresh.api.submit({ ...session, previewRef })).status).toBe("unknown");
    const retry = await fresh.open();
    await retry.edit(17);
    const other = await retry.preview();
    await expect(fresh.api.submit({ ...session, previewRef: other.previewRef })).rejects.toThrow(
      /unknown/,
    );
    expect(fresh.controls.writes).toBe(0);
  });
  it("expires workspaces without reviving pending approvals", async () => {
    const h = await harness();
    const { work, edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    const state = await h.api.submit({ ...session, previewRef });
    h.advance(86401000);
    await expect(h.api.read(work)).rejects.toThrow();
    expect(h.approvals.get(String(state.approvalId))?.status).toBe("superseded");
    expect(h.controls.writes).toBe(0);
  });
});

describe("Resource recovery and competing events", () => {
  it("keeps editing while the provider has committed but has not yet replied", async () => {
    const h = await harness(undefined, "draft_write");
    const { work, edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    const gate = signal(),
      entered = signal();
    h.controls.afterWrite = () => {
      entered.resolve();
      return gate.promise;
    };
    const pending = h.api.submit({ ...session, previewRef });
    await entered.promise;
    try {
      await edit(19, 1);
    } finally {
      gate.resolve();
      await pending;
    }
    expect((await h.api.read(work)).rows[0]).toMatchObject({
      base: { dueDate: day(17) },
      values: { dueDate: day(19) },
      dirty: true,
    });
  });
  it("keeps the durable result when a workspace is discarded during dispatch", async () => {
    const h = await harness(undefined, "draft_write");
    const { work, edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    h.controls.beforeWrite = async () => {
      await h.api.discard(work);
    };
    const result = await h.api.submit({ ...session, previewRef });
    expect(result).toMatchObject({ status: "applied", refresh: "unavailable" });
    expect((await h.api.submit({ ...session, previewRef })).status).toBe("applied");
    expect(h.controls.writes).toBe(1);
  });
  it("does not let remote drift in one independent proposal erase another decision", async () => {
    const h = await harness();
    const { work, a, b, propose } = await h.open();
    const { proposalId, proposalRevision } = await propose([a, b]);
    const p = { ...work, proposalId, proposalRevision };
    const review = await h.api.receiveProposal({
      ...p,
      items: [candidate("r1", 15), candidate("r2", 20)],
    });
    h.rows.splice(0, 1, record("7", 13));
    const result = await h.api.accept({
      ...p,
      items: review.map((item) => ({
        itemId: item.itemId,
        expectedRevision: item.currentRevision,
      })),
    });
    expect(result.accepted).toHaveLength(1);
    expect(result.conflicts).toHaveLength(1);
    expect(result.workspace.rows.map((r) => r.values.dueDate)).toEqual([day(12), day(20), day(18)]);
  });
  it("loses an outstanding grant on restart and cannot resume it through the ordinary router", async () => {
    const h = await harness();
    const { edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    await h.api.submit({ ...session, previewRef });
    const resume = await h.approve(previewRef);
    h.close();
    const fresh = await harness(h.dir);
    fresh.uiActions.recoverOnStartup();
    expect(fresh.approvals.get(resume.approvalId)?.status).toBe("superseded");
    expect((await fresh.api.resume(resume)).status).toBe("rejected");
    expect(fresh.controls.writes).toBe(0);
  });
});

it("serves an opt-in facet through the assembled Coco runtime without exposing private operations", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-resource-runtime-"));
  try {
    const runtime = await createCocoRuntime(loadAndStripEnv({ DATA_DIR: dir }, {}));
    try {
      const { bridge, pluginHost } = runtime.services;
      const sessionId = (await bridge.getSnapshot()).sessionId;
      const client = createRouterClient(appRouter, { context: runtime.services });
      const api = client.resources;
      if (!sessionId) throw Error("Missing local session");
      pluginHost.activate(manifest, {
        ...manifest,
        declare(b) {
          b.operation({
            operationId: listId,
            system: owner,
            description: "Example list",
            hasWrites: false,
            declaredRiskLevel: "read",
            inputSchema: z.strictObject({}),
            preview: async () => ({
              targetUris: [],
              preimageHash: "read",
              affectedRows: 0,
              diffs: [],
            }),
            execute: async () => ({ outcome: "confirmed", data: [record("1", 12)] }),
          });
          b.resource?.({
            version: 1,
            key: "item",
            label: "Items",
            titleField: "title",
            fields: { title: { label: "Title", type: "text" } },
            queries: { list: { operationId: listId } },
          });
        },
      });
      const { dataRef } = await api.query({ sessionId, operationId: listId, params: {} });
      expect((await api.readPage({ sessionId, dataRef })).rows).toEqual([
        { values: { title: "Same" } },
      ]);
      await expect(api.readPage({ sessionId: "wrong", dataRef })).rejects.toThrow();
      pluginHost.unload(owner);
      await expect(api.readPage({ sessionId, dataRef })).rejects.toThrow();
    } finally {
      await runtime.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Resource isolation", () => {
  it("does not put actual targets or adapter payloads into the model receipt", async () => {
    const h = await harness(undefined, "draft_write");
    const { page, edit, preview } = await h.open();
    await edit(17);
    const { previewRef } = await preview();
    const [one, two] = await Promise.all([
      h.api.submit({ ...session, previewRef }),
      h.api.submit({ ...session, previewRef }),
    ]);
    expect([one.status, two.status].sort()).toEqual(["applied", "pending"]);
    const receipt = h.receipts.listPending(session.sessionId);
    expect(receipt[0]?.entityUri).toBe(page.rows[0]?.invalidationUri);
    expect(JSON.stringify(receipt)).not.toMatch(/never persist|items:june:Item|2027-06/);
    expect(h.controls.writes).toBe(1);
  });
  it("requires positive reconciliation before releasing an unknown target", async () => {
    const h = await harness(undefined, "draft_write");
    const { edit, preview } = await h.open();
    await edit(17);
    h.controls.unknown = true;
    const { previewRef } = await preview();
    const result = await h.api.submit({ ...session, previewRef });
    expect(result.status).toBe("unknown");
    await expect(h.api.refresh({ ...session, actionId: previewRef })).rejects.toThrow();
    await h.rpc.changeset.settleUnknown({
      changesetId: String(result.changesetId),
      stepId: "apply",
      resolution: "rejected",
      note: "Fixture confirmed that the write did not occur",
    });
    expect((await h.api.status({ ...session, actionId: previewRef })).status).toBe("rejected");
    expect((await h.api.submit({ ...session, previewRef })).status).toBe("rejected");
    expect(h.controls.writes).toBe(1);
  });
  it("rejects a new plugin claiming the private id and blocks raw RPC even with an operator", async () => {
    const h = await harness();
    const fake = { ...manifest, name: "example.other" };
    expect(() =>
      h.host.activate(fake, {
        ...fake,
        declare(b) {
          b.operation({ operationId: writeId } as OperationDefinition);
        },
      }),
    ).toThrow(/already registered/);
    await expect(
      h.rpc.plugin.invokeOperation({ pluginName: owner, operationId: writeId, input: { id: "7" } }),
    ).rejects.toThrow();
    expect(h.controls.writes).toBe(0);
  });
  it("checks the connection after asynchronous reads and does not let a failed request change a draft", async () => {
    const h = await harness();
    const { edit } = await h.open();
    h.controls.beforeRead = async () => {
      h.controls.revision++;
    };
    await expect(edit(16)).rejects.toThrow();
    expect(h.controls.writes).toBe(0);
  });
  it("applies the projection budget before sending selected drafts", async () => {
    const h = await harness();
    for (const row of h.rows) row.title = "X".repeat(3500);
    const { propose } = await h.open();
    await expect(propose()).rejects.toThrow(/8 KiB/);
    expect(h.controls.writes).toBe(0);
  });
});

it("does not forward person or relation IDs in a model projection", () => {
  const { spec } = parseResource(owner, {
    version: 1,
    key: "note",
    label: "Notes",
    titleField: "title",
    fields: {
      title: { type: "text", label: "Title" },
      people: { type: "person", multiple: true, label: "People" },
      parent: { type: "reference", resourceKey: "note", label: "Parent" },
    },
    queries: { list: { operationId: "list" } },
  });
  expect(
    proposalValues(
      spec,
      {
        people: [{ id: "internal-id", label: "Ada" }],
        parent: { id: "record-id", label: "Summary" },
        other: "hidden",
      },
      ["people", "parent"],
    ),
  ).toEqual({ people: ["Ada"], parent: "Summary" });
});
