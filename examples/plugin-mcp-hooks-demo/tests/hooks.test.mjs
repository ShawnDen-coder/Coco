import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

const root = join(import.meta.dirname, "../dist");
const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const { hooks } = read("hooks.json");

function run(event, input) {
  const [handler] = hooks[event];
  assert.equal(handler.command, "node");
  return execFileSync(
    process.execPath,
    handler.args.map((arg) => arg.replace(/^\$\{PLUGIN_ROOT\}/, root)),
    {
      input: JSON.stringify({ hook_event_name: event, tool_input: input }),
      encoding: "utf8",
    },
  ).trim();
}

it("ships the MCP settings, skill and executable ESM hooks together", () => {
  assert.equal(read("mcp.json").mcpServers.deepwiki.type, "streamable-http");
  assert.match(readFileSync(join(root, "skills/mcp-hooks-demo/SKILL.md"), "utf8"), /demo/i);
  assert.match(JSON.parse(run("UserPromptSubmit")).additional_context, /demo-hook/);
  assert.equal(JSON.parse(run("PreToolUse", { path: ".env.local" })).decision, "deny");
  assert.equal(run("PreToolUse", { path: ".env.example" }), "");
});
