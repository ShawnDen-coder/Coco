import { appendFileSync } from "node:fs";
import { join } from "node:path";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const event = JSON.parse(Buffer.concat(chunks).toString());
if (process.cwd() !== process.env.PLUGIN_ROOT) process.exit(1);
appendFileSync(join(process.env.PLUGIN_DATA, "events.jsonl"), JSON.stringify(event) + "\n");
const send = (value) => console.log(JSON.stringify(value));
switch (event.hook_event_name) {
  case "SessionStart":
    send({ additional_context: "fixture-session-context" });
    break;
  case "UserPromptSubmit":
    if (event.prompt === "reject-this") send({ decision: "deny", reason: "fixture-denial" });
    else send({ additional_context: "fixture-user-context" });
    break;
  case "PreToolUse":
    if (event.tool_input.path === "blocked")
      send({ decision: "deny", reason: "fixture-tool-denial" });
    else send({ decision: "allow" });
    break;
  case "PostToolUse":
    send({ additional_context: "fixture-result-context" });
    break;
  case "Stop":
    if (!event.continuation_active) send({ decision: "continue", reason: process.argv[2] });
}
