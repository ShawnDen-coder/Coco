import assert from "node:assert/strict";
import { it } from "node:test";
import { OP_ADD_NOTE, OP_LIST_NOTES, OP_REMOVE_NOTE } from "../dist/contract.js";
import { serverFacet } from "../dist/server.js";
import { webFacet } from "../dist/web.js";

it("registers the notes view and validates add, list and remove through the shipped facets", async () => {
  const operations = new Map();
  serverFacet.declare({ operation: (op) => operations.set(op.operationId, op) });
  let nav;
  webFacet.declare(
    {
      sidebarNavItem: (item) => {
        nav = item;
      },
    },
    { React: { createElement: (type) => ({ type }) } },
  );
  assert.equal(nav.isActive({ activeView: "hello_notes" }), true);
  assert.equal(typeof nav.renderView().type, "function");
  const add = operations.get(OP_ADD_NOTE);
  assert.equal(add.inputSchema.safeParse({ text: " " }).success, false);
  const { data } = add.inputSchema.safeParse({ text: " test " });
  const {
    data: { note },
  } = await add.execute(data);
  assert.equal(note.text, "test");
  const list = async () => (await operations.get(OP_LIST_NOTES).execute({})).data.notes;
  assert.equal((await list())[0].id, note.id);
  await operations.get(OP_REMOVE_NOTE).execute({ id: note.id });
  assert.equal(
    (await list()).some((item) => item.id === note.id),
    false,
  );
});
