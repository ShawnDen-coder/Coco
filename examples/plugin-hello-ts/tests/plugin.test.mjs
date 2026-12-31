import assert from "node:assert/strict";
import { it } from "node:test";
import { greet } from "../dist/contract.js";
import server from "../dist/server.js";
import web from "../dist/web.js";

it("loads the generated ESM pair with only the host APIs", async () => {
  let operation;
  server.declare({
    operation(def) {
      operation = def;
    },
  });
  assert.equal(operation.operationId, greet);
  assert.equal(operation.inputSchema.safeParse({ name: " " }).success, false);
  const parsed = operation.inputSchema.safeParse({ name: " Ada " });
  assert.equal((await operation.execute(parsed.data)).data.message, "Hello, Ada!");
  let view;
  web.declare(
    {
      appView(spec, component) {
        view = { spec, component };
      },
    },
    { React: { createElement: (type) => type, useState: (value) => [value, () => {}] } },
  );
  assert.equal(view.spec.id, "hello");
  assert.equal(view.component(), "div");
});
