import { join } from "node:path";
import { createInterface } from "node:readline";

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === "initialize")
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1" },
    };
  else if (method === "tools/list") {
    const name = params?.cursor ? "echo.two" : "echo_one";
    result = {
      tools: [
        {
          name,
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
        },
      ],
      ...(params?.cursor ? {} : { nextCursor: "page-two" }),
    };
  } else if (method === "tools/call") {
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
