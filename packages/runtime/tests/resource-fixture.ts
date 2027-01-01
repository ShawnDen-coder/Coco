import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRouterClient } from "@orpc/server";
import { onTestFinished } from "vitest";
import { z } from "zod";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "../src/bridge/plugin-tools.js";
import { createPersistentApprovalStore } from "../src/domain/approvals.js";
import { localPrincipal } from "../src/domain/auth.js";
import { createChangeSetEngine } from "../src/domain/changesets.js";
import { createContextReceiptStore } from "../src/domain/context-receipts.js";
import { createDataSnapshotStore } from "../src/domain/data-snapshots.js";
import { createOperationRegistry, type OperationDefinition } from "../src/domain/operations.js";
import { createPluginHost, type ServerPluginFacet } from "../src/domain/plugin-loader.js";
import { createResourceRuntime } from "../src/domain/resources.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { createUiActionRegistry } from "../src/domain/ui-actions.js";
import { appRouter, type RpcContext } from "../src/rpc/router.js";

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
    prepares: 0,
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
          get: {
            operationId: `${owner}.get`,
            prepareInput: (t) => {
              controls.prepares++;
              return { id: t.entityId };
            },
          },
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
    write,
    read,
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

export { candidate, day, harness, listId, manifest, owner, record, session, signal, writeId };

export function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("Incomplete resource fixture");
  return value;
}
