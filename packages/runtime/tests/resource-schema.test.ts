import type { ResourceRead, ResourceReadResult, ResourceSchema } from "@coco/plugin-sdk/runtime";
import { expect, it } from "vitest";
import { z } from "zod";
import { resourceTool } from "../src/bridge/resource-tool.js";
import { candidate, day, harness, required, session, signal } from "./resource-fixture.js";

async function dynamic() {
  const h = await harness();
  const meta = {
    name: "example.dynamic",
    title: "Dynamic",
    description: "Example",
    version: "1.0.0",
  };
  const source = { scope: "june", connectionRef: "one", connectionRevision: 1 };
  const entity = { key: "Item", label: "事项", identity: "v1" };
  const entities = [entity];
  const fields: ResourceSchema["fields"] = {
    title: { identity: "t", field: { type: "text", label: "Title" }, shareable: true },
    dueDate: {
      identity: "d",
      field: { type: "date", label: "日期" },
      writable: true,
      shareable: true,
    },
    ...Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [
        `extra${i}`,
        { identity: `e${i}`, field: { type: "text", label: "Hidden" } },
      ]),
    ),
  };
  const c = {
    scope: "june",
    type: "Item",
    lists: [] as string[][],
    complete: true,
    descriptions: 0,
    beforeDescribe: async () => {},
    beforeList: async () => {},
    afterGet: async () => {},
  };
  h.host.activate(meta, {
    ...meta,
    declare(b) {
      b.resourceProvider?.({
        version: 1,
        key: "records",
        system: "items",
        source: () => source,
        modelFields: { Item: ["title", "dueDate", "status"] },
        read: {
          ...h.read,
          operationId: "example.dynamic.read",
          inputSchema: z.custom<ResourceRead>(),
          async execute(q): Promise<{ outcome: "confirmed"; data: ResourceReadResult }> {
            if (q.kind === "discover")
              return { outcome: "confirmed", data: { entities, complete: true } };
            if (q.kind === "describe") {
              c.descriptions++;
              const schema = structuredClone({
                entity: required(entities.find((e) => e.key === q.entity)),
                fields,
                titleField: "title",
              });
              await c.beforeDescribe();
              return { outcome: "confirmed", data: { schema, complete: c.complete as true } };
            }
            const rows = h.rows.map((r) => ({
              type: c.type,
              id: r.id,
              scope: c.scope,
              values: { ...r, extra0: "PRIVATE" },
            }));
            if (q.kind === "get") {
              await c.afterGet();
              return {
                outcome: "confirmed",
                data: { row: required(rows.find((r) => r.id === q.id)) },
              };
            }
            c.lists.push(q.fields);
            await c.beforeList();
            return {
              outcome: "confirmed",
              data: { rows: rows.slice(q.offset, q.offset + q.limit), hasMore: false },
            };
          },
        },
        action: {
          accepts: (s) =>
            s.fields.dueDate?.identity === "d" && s.fields.dueDate.field.type === "date",
          entity: "Item",
          key: "reschedule",
          label: "Move",
          inputs: ["dueDate"],
          proposalFields: ["title", "dueDate"],
          operation: { ...h.write, operationId: "example.dynamic.move" },
          prepareInput: ({ entityId, scope }, v) => ({
            listId: scope,
            id: entityId,
            dueDate: String(v.dueDate),
          }),
        },
      });
    },
  });
  const { api } = h;
  const discover = async () => required((await api.discover({ ...session })).matches[0]).typeRef;
  const typeRef = await discover();
  const describe = (refresh = false) =>
    api.describe({ ...session, typeRef, refresh, query: "日期" });
  const { schemaRef } = await describe();
  const query = () => api.query({ ...session, schemaRef, fields: ["dueDate"] });
  const open = async (ref?: string) => h.open(ref ?? (await query()).dataRef);
  return {
    ...h,
    c,
    fields,
    source,
    entity,
    entities,
    discover,
    describe,
    schemaRef,
    typeRef,
    query,
    open,
  };
}
it("bounds selection reads and verifies schema once on each side of each handoff phase", async () => {
  const h = await dynamic();
  for (let i = h.rows.length; i < 20; i++)
    h.rows.push({ id: String(100 + i), title: "Same", dueDate: day(12), other: "hidden" });
  const { work, page } = await h.open();
  const rowRefs = page.rows.map((row) => required(row.rowRef));
  expect(rowRefs).toHaveLength(20);
  const start = h.c.descriptions;
  let active = 0,
    peak = 0,
    reads = 0;
  h.c.afterGet = async () => {
    reads++;
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
  };
  await expect(h.api.handoff({ ...work, rowRefs, viewId: "invalid_view" })).rejects.toThrow();
  const { owner, viewId, contextRef } = await h.api.handoff({
    ...work,
    rowRefs,
    viewId: "prototype",
  });
  expect((await h.api.takeContext({ ...session, owner, viewId, contextRef })).records).toHaveLength(
    20,
  );
  expect(reads).toBe(40);
  expect(peak).toBeLessThanOrEqual(4);
  expect(h.c.descriptions - start).toBe(4);
  const handoff = await h.api.handoff({ ...work, rowRefs, viewId });
  required(h.rows[19]).title = "changed";
  await expect(
    h.api.takeContext({ ...session, owner, viewId, contextRef: handoff.contextRef }),
  ).rejects.toThrow();
});
it("ranks an exact type before multiple pages of partial matches", async () => {
  const h = await dynamic();
  h.entities.unshift(
    ...Array.from({ length: 17 }, (_, i) => ({
      key: `Item${i}`,
      label: "variant",
      identity: `id${i}`,
    })),
  );
  const result = await h.api.discover({ ...session, refresh: true, query: "Item" });
  expect(result.matches[0]?.key).toBe("Item");
  expect(result.nextOffset).toBe(8);
});
it("reads selected columns only, separates snapshots, and discovers additions without reactivation", async () => {
  const h = await dynamic();
  const { api, c, fields, typeRef, schemaRef } = h;
  expect(h.operations.get("example.dynamic.read")).toBeUndefined();
  expect(h.operations.get("example.dynamic.move")).toBeUndefined();
  const { page } = await h.open();
  expect(c.lists).toEqual([["title", "dueDate"]]);
  expect(Object.keys(page.resource.fields)).toEqual(["title", "dueDate"]);
  expect(JSON.stringify(page)).not.toContain("PRIVATE");
  expect(() => h.dataSnapshots.readPage(page.dataRef, { offset: 0, limit: 1 })).toThrow();
  await expect(
    // @ts-expect-error A resource reference cannot be mixed with legacy operation parameters.
    api.query({
      ...session,
      schemaRef,
      fields: ["title"],
      operationId: "example.items.list",
      params: {},
    }),
  ).rejects.toThrow();
  await expect(api.describe({ sessionId: "s2", typeRef })).rejects.toThrow();
  fields.added = { identity: "new", field: { label: "日期 added", type: "text" } };
  expect((await h.describe(true)).matches).toHaveLength(2);
  expect(
    (await api.readPage({ ...session, dataRef: page.dataRef })).resource.fields,
  ).not.toHaveProperty("added");
  h.entities.push({ key: "New", identity: "n", label: "New" });
  const next = await api.discover({ ...session, refresh: true, query: "new" });
  const desc = await api.describe({ ...session, typeRef: required(next.matches[0]).typeRef });
  c.type = "New";
  const q = await api.query({ ...session, schemaRef: desc.schemaRef, fields: ["title"] });
  const other = await api.readPage({ ...session, dataRef: q.dataRef });
  expect(other.resource.action).toBeUndefined();
  expect(other.resource.proposalFields).toEqual([]);
  c.type = "Other";
  await expect(h.query()).rejects.toThrow();
  c.type = "Item";
  h.source.scope = "july";
  c.scope = "july";
  required(fields.dueDate).field = { label: "日期", type: "number" };
  await expect(h.query()).rejects.toThrow();
  const fresh = await api.describe({ ...session, typeRef: await h.discover(), query: "日期" });
  expect(fresh.matches[0]?.field.type).toBe("number");
});
it("drops superseded responses and merges concurrent reads, never partial schemas", async () => {
  const h = await dynamic(),
    started = signal(),
    finish = signal();
  h.c.beforeDescribe = async () => {
    started.resolve();
    await finish.promise;
  };
  const stale = h.describe(true);
  await started.promise;
  h.c.beforeDescribe = async () => {};
  await h.describe(true);
  finish.resolve();
  await expect(stale).rejects.toThrow();
  h.advance(31000);
  const n = h.c.descriptions;
  await Promise.all([h.describe(), h.describe()]);
  expect(h.c.descriptions - n).toBe(1);
  h.c.complete = false;
  await expect(h.describe(true)).rejects.toThrow();
  await expect(h.query()).rejects.toThrow();
});
it("bounds model search, options, result previews and cumulative output; checks the real principal", async () => {
  const h = await dynamic();
  h.fields.status = {
    identity: "s",
    shareable: true,
    field: {
      label: "Status",
      type: "enum",
      options: Array.from({ length: 90 }, (_, i) => ({
        label: "选择".repeat(50),
        value: String(i),
      })),
    },
  };
  const { tool, begin } = resourceTool(h.resources.catalog, session.sessionId);
  let bytes = 0;
  async function call(data: object) {
    const r = await tool.execute("a", data, undefined, undefined, null as never);
    const first = r.content[0];
    if (first?.type !== "text") throw Error("tool content");
    bytes += Buffer.byteLength(first.text);
    expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual("fields" in data ? 4096 : 2048);
    expect(first.text).not.toMatch(/PRIVATE|extra0|Hidden/);
    return JSON.parse(first.text || "{}");
  }
  const provider = (await call({ kind: "providers", query: "example.dynamic" })).matches[0];
  expect(provider).toEqual({ owner: "example.dynamic", provider: "records" });
  const {
    matches: [{ typeRef }],
  } = await call({ kind: "types", query: "事项", ...provider });
  expect(await call({ kind: "field", typeRef, field: "status" })).toMatchObject({
    optionCount: 90,
  });
  const { schemaRef } = await call({ kind: "fields", query: "日期", typeRef });
  expect(schemaRef).toBeTruthy();
  expect(await call({ kind: "fields", query: "日期", typeRef })).toMatchObject({ unchanged: true });
  expect(await call({ kind: "rows", schemaRef, fields: ["extra0"] })).toHaveProperty("error");
  const result = await call({ kind: "rows", schemaRef, fields: ["dueDate"] });
  expect(result.preview[0]).toEqual({ dueDate: day(12) });
  await expect(h.api.query({ ...session, schemaRef, fields: ["title"] })).rejects.toThrow();
  let offset = 0;
  for (let i = 0; i < 24; i++) {
    const page = await call({ kind: "options", typeRef, field: "status", offset });
    if (!i) expect(page.nextOffset).toBeGreaterThan(0);
    offset = page.nextOffset;
  }
  expect(bytes).toBeGreaterThan(14000);
  expect(bytes).toBeLessThanOrEqual(16384);
  begin();
  expect(await call({ kind: "types" })).toHaveProperty("matches");
});
type H = Awaited<ReturnType<typeof dynamic>>;
const cases: [string, boolean, (h: H) => void][] = [
  [
    "add",
    true,
    (h) => {
      h.fields.newField = required(h.fields.extra0);
    },
  ],
  [
    "unrelated type",
    true,
    (h) => {
      required(h.fields.extra0).field.type = "number";
    },
  ],
  [
    "translation",
    true,
    (h) => {
      required(h.fields.dueDate).field.label = "Renamed";
    },
  ],
  [
    "unrelated option",
    true,
    (h) => {
      required(h.fields.extra1).field = {
        label: "Name",
        type: "enum",
        options: [{ label: "A", value: "a" }],
      };
    },
  ],
  [
    "type",
    false,
    (h) => {
      required(h.fields.dueDate).field.type = "text";
    },
  ],
  [
    "deleted",
    false,
    (h) => {
      delete h.fields.dueDate;
    },
  ],
  [
    "recreated",
    false,
    (h) => {
      required(h.fields.dueDate).identity = "other";
    },
  ],
  [
    "write revoked",
    false,
    (h) => {
      required(h.fields.dueDate).writable = false;
    },
  ],
  [
    "project",
    false,
    (h) => {
      h.c.scope = "july";
    },
  ],
  [
    "partial",
    false,
    (h) => {
      h.c.complete = false;
    },
  ],
  [
    "read revoked",
    false,
    (h) => {
      delete h.fields.title;
    },
  ],
  [
    "entity",
    false,
    (h) => {
      h.c.type = "Other";
    },
  ],
  [
    "generation",
    false,
    (h) => {
      h.entity.identity = "new";
    },
  ],
];
for (const phase of ["before preview", "after approval", "during final preflight"]) {
  it.each(cases)(`${phase}: %s`, async (_, ok, mutate) => {
    const h = await dynamic(),
      w = await h.open();
    await w.edit(17);
    if (phase === "before preview") mutate(h);
    if (!ok && phase === "before preview") {
      await expect(w.preview()).rejects.toThrow();
      expect(h.controls.writes).toBe(0);
      return;
    }
    const { previewRef } = await w.preview();
    const pending = await h.api.submit({ ...session, previewRef });
    expect(pending.status).toBe("needs_approval");
    const approved = await h.approve(pending.actionId);
    if (phase === "after approval") mutate(h);
    if (phase === "during final preflight") {
      const before = h.controls.previews;
      h.controls.beforePreview = async () => {
        if (h.controls.previews === before + 2) mutate(h);
      };
    }
    const result = await h.api.resume(approved);
    expect(h.controls.writes).toBe(ok ? 1 : 0);
    expect(result.status).toBe(ok ? "applied" : "conflict");
  });
}

it("freezes a changed mapping, supersedes its approval on refresh and never restores old authority", async () => {
  const h = await dynamic(),
    w = await h.open();
  await w.edit(17);
  const { previewRef } = await w.preview();
  const pending = await h.api.submit({ ...session, previewRef });
  required(h.fields.dueDate).writable = false;
  await h.describe(true);
  expect((await h.api.status({ ...session, actionId: previewRef })).status).toBe("conflict");
  expect(h.approvals.get(required(pending.approvalId))?.status).toBe("superseded");
  const comparison = await h.api.read(w.work);
  expect(comparison.frozen).toBe(true);
  expect(comparison.rows[0]?.values.dueDate).toBe(day(17));
  required(h.fields.dueDate).writable = true;
  await expect(w.preview()).rejects.toThrow();
  delete h.fields.dueDate;
  await expect(h.api.read(w.work)).rejects.toThrow();
  await expect(h.api.readPage({ ...session, dataRef: w.page.dataRef })).rejects.toThrow();
  await h.api.discard(w.work);
  expect(h.controls.writes).toBe(0);
});
it("invalidates in-progress proposals when sharing permission is lost; unrelated approvals survive", async () => {
  const h = await dynamic(),
    w = await h.open();
  const { proposalId, proposalRevision } = await w.propose();
  await w.edit(17);
  const { previewRef } = await w.preview();
  const pending = await h.api.submit({ ...session, previewRef });
  required(h.fields.title).shareable = false;
  await expect(
    h.api.receiveProposal({
      ...w.work,
      proposalId,
      proposalRevision,
      items: [candidate("r2", 18)],
    }),
  ).rejects.toThrow();
  await expect(w.propose()).rejects.toThrow();
  expect((await h.api.status({ ...session, actionId: pending.actionId })).status).toBe(
    "needs_approval",
  );
  expect(h.controls.writes).toBe(0);
});
it("does not treat transient metadata failures as denial, and checks authorization again after list", async () => {
  const h = await dynamic(),
    w = await h.open();
  await w.edit(17);
  const { previewRef } = await w.preview();
  const pending = await h.api.submit({ ...session, previewRef });
  h.c.beforeDescribe = async () => {
    throw Error("network");
  };
  await expect(h.api.read(w.work)).rejects.toThrow("SCHEMA_UNAVAILABLE");
  expect((await h.api.status({ ...session, actionId: pending.actionId })).status).toBe(
    "needs_approval",
  );
  h.c.beforeDescribe = async () => {};
  h.c.beforeList = async () => {
    h.source.connectionRevision++;
  };
  await expect(h.query()).rejects.toThrow();
  expect((await h.api.status({ ...session, actionId: pending.actionId })).status).toBe("conflict");
});
it("keeps a dynamic unknown lock across connection revisions and never retries after double submission", async () => {
  const h = await dynamic(),
    w = await h.open();
  await w.edit(17);
  const { previewRef } = await w.preview();
  await h.api.submit({ ...session, previewRef });
  const approved = await h.approve(previewRef);
  h.controls.unknown = true;
  const results = await Promise.all([h.api.resume(approved), h.api.resume(approved)]);
  expect(results.map((r) => r.status)).toContain("unknown");
  expect(h.controls.writes).toBe(1);
  h.source.connectionRevision++;
  await h.api.discard(w.work);
  const { schemaRef } = await h.api.describe({ ...session, typeRef: await h.discover() });
  const result = await h.api.query({ ...session, schemaRef, fields: ["dueDate"] });
  const w2 = await h.open(result.dataRef);
  await w2.edit(18);
  const other = await w2.preview();
  await expect(h.api.submit({ ...session, previewRef: other.previewRef })).rejects.toThrow(
    /pending or unknown/,
  );
  expect(h.controls.writes).toBe(1);
});

it("does not let a slow authorized page replace a newer view or resurrect a removed entity", async () => {
  const h = await dynamic(),
    entered = signal(),
    finish = signal();
  const { dataRef } = await h.query();
  h.c.beforeDescribe = async () => {
    entered.resolve();
    await finish.promise;
  };
  const late = h.api.readPage({ ...session, dataRef });
  await entered.promise;
  const fresh = await h.open(
    (await h.resources.catalog.query({ ...session, actor: h.principal }, "example.items.list", {}))
      .dataRef,
  );
  finish.resolve();
  await expect(late).rejects.toThrow();
  await expect(
    h.api.open({ ...session, dataRef: fresh.page.dataRef, pageRef: required(fresh.page.pageRef) }),
  ).resolves.toBeDefined();
  h.entities.length = 0;
  expect((await h.api.discover({ ...session, refresh: true })).matches).toEqual([]);
  await expect(h.query()).rejects.toThrow();
  await expect(h.api.readPage({ ...session, dataRef })).rejects.toThrow();
});
it("maintains limits when a single model row is too wide or a private snapshot cannot be stored", async () => {
  const h = await dynamic();
  const { tool } = resourceTool(h.resources.catalog, session.sessionId);
  async function call(args: object) {
    const r = await tool.execute("row", args, undefined, undefined, {} as never);
    const first = r.content[0];
    if (first?.type !== "text") throw Error("Expected text");
    expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(4096);
    expect(first.text).not.toContain("超宽");
    return JSON.parse(first.text);
  }
  for (const row of h.rows) row.title = "超宽".repeat(2000);
  const typeRef = (await call({ kind: "types" })).matches[0].typeRef;
  const { schemaRef } = await call({ kind: "fields", typeRef });
  const args = { kind: "rows", fields: ["title"], schemaRef };
  expect(await call(args)).toMatchObject({ count: 3, preview: [] });
  for (let i = 1; i < 128; i++) {
    const result = await h.query();
    h.resources.catalog.pinned.add(result.dataRef);
  }
  const last = await h.query();
  h.resources.catalog.pinned.add(last.dataRef);
  expect(await call(args)).toHaveProperty("error");
});
it("revalidates shared fields while accepting dynamic proposals and preserves subsequent edits", async () => {
  const h = await dynamic(),
    w = await h.open();
  const { proposalId, proposalRevision } = await w.propose([w.a, w.b]);
  const proposal = { ...w.work, proposalId, proposalRevision };
  const review = await h.api.receiveProposal({
    ...proposal,
    items: [candidate("r1", 17), candidate("r2", 18)],
  });
  const itemId = required(review[0]).itemId;
  const accepted = await h.api.accept({ ...proposal, items: [{ itemId, expectedRevision: 0 }] });
  expect(accepted.accepted).toEqual([itemId]);
  expect(accepted.workspace.rows[1]?.dirty).toBe(false);
  const { previewRef } = await w.preview();
  await h.api.submit({ ...session, previewRef });
  const approval = await h.approve(previewRef);
  expect(h.controls.writes).toBe(0);
  const entered = signal(),
    finish = signal();
  h.controls.afterWrite = async () => {
    entered.resolve();
    await finish.promise;
  };
  const dispatched = h.api.resume(approval);
  await entered.promise;
  await w.edit(19, 1);
  finish.resolve();
  expect((await dispatched).status).toBe("applied");
  const current = await h.api.read(w.work);
  expect(current.rows[0]?.values.dueDate).toBe(day(19));
  const undo = await h.api.undo({ ...w.work, expectedRevision: current.revision });
  expect(undo.rows[0]?.values.dueDate).toBe(day(17));
  expect(h.controls.writes).toBe(1);
});

it("keeps provider operations private even on the legacy tool fallback and rejects unsafe re-registration", async () => {
  const h = await dynamic();
  const id = "example.dynamic.read";
  const result = await required(h.cli).execute(
    "read",
    { operationId: id, params: {} },
    undefined,
    undefined,
    {} as never,
  );
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|extra0|Hidden/);
  expect(h.c.lists).toHaveLength(0);
  const meta = {
    name: "example.invalid",
    title: "Invalid",
    description: "Example",
    version: "1.0.0",
  };
  expect(() =>
    h.host.activate(meta, {
      ...meta,
      declare(b) {
        b.operation({
          ...h.read,
          operationId: id,
          inputSchema: z.strictObject({}),
          execute: async () => ({ outcome: "confirmed" }),
        });
      },
    }),
  ).toThrow(/already registered/);
  expect(h.operations.get(id)).toBeUndefined();
});
