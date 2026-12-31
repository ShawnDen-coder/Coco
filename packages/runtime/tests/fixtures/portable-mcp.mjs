import { join } from "node:path";
import { createInterface } from "node:readline";

let revision = 0;
const notify = () =>
  console.log(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === "initialize")
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: "fixture", version: "1" },
    };
  else if (method === "tools/list") {
    const name = params?.cursor ? "echo.two" : revision ? "updated_" + revision : "echo_one";
    if (revision === 1 && !params?.cursor) {
      revision++;
      notify(); // supersede an in-flight, paginated response
    }
    if (revision === 3) {
      console.log(
        JSON.stringify({ id, jsonrpc: "2.0", error: { code: -32603, message: "fixture" } }),
      );
      continue;
    }
    result = {
      tools: [
        {
          name,
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: revision === 0 },
        },
      ],
      ...(params?.cursor ? {} : { nextCursor: "page-two" }),
    };
  } else if (method === "tools/call") {
    if (params.arguments?.change) {
      revision++;
      notify();
    }
    const { PLUGIN_DATA, PLUGIN_ROOT, EXAMPLE } = process.env;
    const valid =
      process.cwd() === PLUGIN_DATA &&
      EXAMPLE === join(PLUGIN_ROOT, "example") &&
      process.argv[2] === PLUGIN_DATA;
    result = {
      content: [{ type: "text", text: valid ? "fixture-output" : "bad-environment" }],
      isError: false,
    };
  } else result = {};
  console.log(JSON.stringify({ id, jsonrpc: "2.0", result }));
}
