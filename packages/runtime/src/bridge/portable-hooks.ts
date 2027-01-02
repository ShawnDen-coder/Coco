import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ExtensionFactory,
  ToolCallEvent,
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";
import { logDiagnostic } from "../logger.js";
import type { CocoBridgeOptions, SessionSlot } from "./types.js";

const MAX_CONTINUATIONS = 3;

function toolProfile(
  event: ToolCallEvent | ToolResultEvent,
  cwd: string,
  builtin: boolean,
  mcpName?: string,
) {
  const { toolName, input } = event;
  if (mcpName !== undefined) {
    const profile = { name: "mcp", input: { name: mcpName, arguments: input } };
    if (event.type === "tool_call") return profile;
    const details = event.details as { originalName?: string; isError?: boolean } | undefined;
    if (details?.originalName !== mcpName) return;
    return {
      ...profile,
      result: {
        content: event.content,
        isError: details.isError,
        ...(event.structuredContent === undefined
          ? {}
          : { structuredContent: event.structuredContent }),
      },
    };
  }
  // Do not infer semantics for third-party tools from a familiar name or argument.
  if (!builtin) return;
  if ((toolName === "bash" || toolName === "powershell") && typeof input.command === "string") {
    const profile = { name: "shell", input: { command: input.command } };
    if (event.type === "tool_call") return profile;
    const result = event.structuredContent as { exit_code?: number; output?: string } | undefined;
    if (Number.isInteger(result?.exit_code) && typeof result?.output === "string")
      return { ...profile, result: { exit_code: result.exit_code, output: result.output } };
    return;
  }
  if (
    !("path" in input) ||
    typeof input.path !== "string" ||
    !["read", "edit", "write"].includes(toolName)
  )
    return;
  let path: string;
  try {
    const target = input.path.replace(/^~(?=$|[/\\])/, () => homedir());
    path = resolve(cwd, target.startsWith("file://") ? fileURLToPath(target) : target);
  } catch {
    return;
  }
  const profile =
    toolName === "read"
      ? { name: "file.read", input: { path } }
      : { name: "file.modify", input: { operations: [{ kind: toolName, path }] } };
  if (event.type === "tool_call") return profile;
  if (event.isError)
    return {
      ...profile,
      result: { error: event.content.map((c) => (c.type === "text" ? c.text : "")).join("\n") },
    };
  if (toolName !== "read") return { ...profile, result: {} };
  const content = event.content.map((c) =>
    c.type === "text"
      ? { type: "text", text: c.text }
      : { type: "binary", media_type: c.mimeType, data: c.data },
  );
  return { ...profile, result: { content } };
}

export function portableHooks(
  options: CocoBridgeOptions,
  sessionId: string,
  isNew: boolean,
  getSlot: () => SessionSlot | undefined,
  sessionCwd?: string,
): ExtensionFactory {
  const hooks = options.pluginHooks;
  const common = { session_id: sessionId, cwd: resolve(sessionCwd ?? options.workspaceDir) };
  let needsStart = isNew;
  let continuations = 0;
  return (pi) => {
    if (!hooks) return;
    pi.on("before_agent_start", async () => {
      continuations = 0;
      const slot = getSlot();
      const contexts = slot?.promptContexts ?? [];
      if (slot) slot.promptContexts = [];
      if (needsStart) {
        needsStart = false;
        const started = await hooks.runEvent("SessionStart", common);
        contexts.unshift(...started.additionalContexts);
      }
      if (contexts.length)
        return {
          message: {
            customType: "coco.plugin-context",
            display: false,
            content: contexts.join("\n\n"),
          },
        };
    });
    pi.on("message_start", (event) => {
      if (event.message.role === "user") continuations = 0;
    });
    // Queued prompts bypass before_agent_start. Only inject context after
    // Pi actually consumes the matching steer/follow-up, never on withdrawal.
    pi.on("context", (event) => {
      const contexts = getSlot()?.queuedContexts?.splice(0);
      if (contexts?.length)
        return {
          messages: [
            ...event.messages,
            {
              role: "custom",
              customType: "coco.plugin-context",
              display: false,
              content: contexts.join("\n\n"),
              timestamp: Date.now(),
            },
          ],
        };
    });

    const toolInput = (event: ToolCallEvent | ToolResultEvent) => {
      const builtin = pi
        .getAllTools()
        .some((tool) => tool.name === event.toolName && tool.sourceInfo.source === "builtin");
      const mcpName = options.mcpHost?.findTool(event.toolName)?.originalName;
      const profile = toolProfile(event, common.cwd, builtin, mcpName);
      return {
        ...common,
        tool_use_id: event.toolCallId,
        tool_name: event.toolName,
        tool_input: event.input,
        ...(profile ? { tool_profile: profile } : {}),
      };
    };
    pi.on("tool_call", async (event) => {
      const result = await hooks.runEvent("PreToolUse", toolInput(event));
      if (result.blockReason) return { block: true, reason: result.blockReason };
      // All remaining Coco approval prompts are mandatory policy boundaries.
      // An allow satisfies portable permission only, never bypasses those gates.
    });
    pi.on("tool_result", async (event) => {
      const { content, details, isError, structuredContent, usage } = event;
      const result = await hooks.runEvent("PostToolUse", {
        ...toolInput(event),
        tool_result: { content, details, isError, structuredContent, usage },
      });
      if (result.additionalContexts.length)
        return {
          content: [
            ...content,
            ...result.additionalContexts.map((text) => ({ type: "text" as const, text })),
          ],
          structuredContent,
        };
    });
    pi.on("agent_before_settle", async (event, ctx) => {
      if (
        event.outcome !== "completed" ||
        event.continue ||
        event.context.pendingMessages.length ||
        ctx.signal?.aborted
      )
        return;
      const slot = getSlot();
      const generation = slot?.requestGeneration;
      const { continueReasons } = await hooks.runEvent("Stop", {
        ...common,
        continuation_active: continuations > 0,
      });
      if (!continueReasons?.length) return;
      if (
        continuations >= MAX_CONTINUATIONS ||
        ctx.signal?.aborted ||
        ctx.hasPendingMessages() ||
        slot?.requestGeneration !== generation
      ) {
        logDiagnostic("hook.continuation_skipped");
        return;
      }
      continuations++;
      return {
        continue: true,
        entries: [
          {
            type: "custom_message",
            customType: "coco.plugin-continuation",
            display: false,
            content: continueReasons.join("\n\n"),
          },
        ],
      };
    });
  };
}
