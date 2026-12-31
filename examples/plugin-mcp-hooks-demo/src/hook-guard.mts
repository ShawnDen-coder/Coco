let raw = "";
for await (const chunk of process.stdin) {
  raw += chunk;
}

let event: { hook_event_name?: string; tool_input?: unknown };
try {
  event = JSON.parse(raw || "{}") ?? {};
} catch {
  process.exit(0);
}

if (event.hook_event_name === "UserPromptSubmit") {
  console.log(
    JSON.stringify({
      additional_context: "[demo-hook] Answers using demo.mcp-hooks tools should stay concise.",
    }),
  );
  process.exit(0);
}

if (event.hook_event_name === "PreToolUse") {
  const serialized = JSON.stringify(event.tool_input ?? {});
  if (
    /(?:^|[\s"'/\\])\.env(?:\.(?!example\b|schema\b)[a-z0-9_.-]+)?(?=$|[\s"'/\\,;}])/i.test(
      serialized,
    )
  ) {
    console.log(
      JSON.stringify({ decision: "deny", reason: "demo-hook blocked tool access to .env" }),
    );
  }
}
