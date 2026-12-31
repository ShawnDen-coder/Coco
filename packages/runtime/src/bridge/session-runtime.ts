import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  type SessionManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { createApprovalController } from "../approval.js";
import type { PersistentApprovalRecord } from "../domain/approvals.js";
import { formatContextReceiptsBlock } from "../domain/context-receipts.js";
import { createHeadlessUiBridge, type HeadlessUiBridge } from "../domain/pi-ui-bridge.js";
import { formatCoreOpenUIPrompt } from "../genui/catalog.js";
import { logWarn } from "../logger.js";
import type { ApprovalRecord } from "../rpc/types.js";
import { ThinkingLevelSchema } from "../rpc/types.js";
import { nowIso } from "../utils.js";
import {
  getPendingApprovals,
  handlePiSessionEvent,
  type SessionEventHost,
} from "./event-mapper.js";
import { bindSelection, initialSelection } from "./model-selection.js";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "./plugin-tools.js";
import type { CocoBridgeOptions, SessionSlot } from "./types.js";

function createClientContextExtension(
  options: CocoBridgeOptions,
  cachedOpenUiSkillNote: string,
  getSlot: () => SessionSlot | undefined,
): ExtensionFactory {
  return (pi) => {
    pi.on("after_provider_response", (event) => {
      const slot = getSlot();
      if (slot?.activeTurnId) slot.lastProviderStatus = event.status;
    });
    pi.on("before_agent_start", async (event) => {
      const slot = getSlot();
      const capabilities = slot?.activeCapabilities ?? { genui: "none" };
      const additions: string[] = [];

      if (capabilities.genui === "openui") {
        const pluginOpenUIComponents = options.pluginHost?.listOpenUIComponents() ?? [];
        additions.push(formatCoreOpenUIPrompt(cachedOpenUiSkillNote, pluginOpenUIComponents));
      } else {
        additions.push(
          "[Client Capability] This client currently renders plain Markdown only. Do not output ```openui blocks.",
        );
      }

      if (capabilities.enabledMcpServers !== undefined && options.mcpHost) {
        const allowed = new Set(capabilities.enabledMcpServers);
        const disabledServers = options.mcpHost
          .listStatus()
          .filter((s) => s.status === "connected")
          .map((s) => `${s.pluginName}/${s.serverName}`)
          .filter((key) => !allowed.has(key));
        if (disabledServers.length > 0) {
          additions.push(
            `[MCP Scope] The following MCP servers are disabled for this session and must not be called: ${disabledServers.join(", ")}.`,
          );
        }
      }

      const glossary = options.extensions?.getActiveGlossary() ?? [];
      if (glossary.length > 0) {
        additions.push(
          [
            "[Active Domain Glossary]",
            ...glossary.map((g) => {
              const aliasText = g.aliases.length > 0 ? ` (aliases: ${g.aliases.join(", ")})` : "";
              return `- ${g.term}${aliasText}: ${g.definition}`;
            }),
          ].join("\n"),
        );
      }

      if (slot && options.contextReceipts) {
        const pending = options.contextReceipts.listPending(slot.sessionId);
        if (pending.length > 0) {
          slot.inFlightReceiptIds = pending.map((r) => r.receiptId);
          additions.push(formatContextReceiptsBlock(pending));
        } else {
          slot.inFlightReceiptIds = [];
        }
      }

      return {
        systemPrompt: `${event.systemPrompt}\n\n${additions.join("\n\n")}`,
      };
    });
  };
}

export interface SessionSeed {
  createdAt?: string;
  updatedAt?: string;
  firstMessage?: string;
  customTitle?: string;
  messageCount?: number;
  diskPath?: string;
}

export async function mountPiSession(
  options: CocoBridgeOptions,
  host: SessionEventHost,
  cachedOpenUiSkillNote: string,
  sessionManager: SessionManager,
  seed?: SessionSeed,
): Promise<SessionSlot> {
  let slotRef: SessionSlot | undefined;
  const pendingUiApprovals = new Map<
    string,
    { record: ApprovalRecord; targetScope: string; canonicalArgsHash: string }
  >();

  const syncSlotStatusAfterApproval = (slot: SessionSlot) => {
    const pendingCount = getPendingApprovals(slot).length;
    if (pendingCount === 0 && slot.session?.isStreaming) {
      host.setSlotStatus(slot, "running");
    } else if (pendingCount === 0) {
      host.setSlotStatus(slot, "idle");
    }
    host.emitSessionUpdated(slot);
  };

  const formatPersistentApprovalPreview = (record: PersistentApprovalRecord): string => {
    const lines = [record.title ?? record.kind];
    if (record.message) lines.push(record.message);
    if (record.serverComputedDiff.length > 0) {
      lines.push("", "Diff:");
      for (const entry of record.serverComputedDiff.slice(0, 20)) {
        lines.push(
          `- ${entry.targetUri} · ${entry.field}: ${JSON.stringify(entry.before)} → ${JSON.stringify(entry.after)}`,
        );
      }
    }
    lines.push("", `argsHash: ${record.canonicalArgsHash.slice(0, 16)}`);
    return lines.join("\n").slice(0, 1500);
  };

  const uiBridge: HeadlessUiBridge | undefined = options.approvals
    ? createHeadlessUiBridge({
        approvals: options.approvals,
        defaultTimeoutMs: options.approvalTimeoutMs,
        onApprovalCreated: (record) => {
          if (!slotRef) return;
          const uiRecord: ApprovalRecord = {
            approvalId: record.approvalId,
            turnId: slotRef.activeTurnId || "pending",
            toolCallId: record.approvalId,
            toolName: record.title ?? "cli_call",
            riskLevel:
              record.riskLevel === "prod_write" || record.riskLevel === "destructive"
                ? "high"
                : "medium",
            preview: formatPersistentApprovalPreview(record),
            expiresAt: record.expiresAt,
          };
          slotRef.pendingUiApprovals.set(record.approvalId, {
            record: uiRecord,
            targetScope: record.targetScope,
            canonicalArgsHash: record.canonicalArgsHash,
          });
          host.setSlotStatus(slotRef, "waiting_approval");
          host.emit({
            type: "approval_required",
            sessionId: slotRef.sessionId,
            approval: uiRecord,
          });
          host.emitSessionUpdated(slotRef);
        },
        onApprovalSettled: (approvalId, decision) => {
          if (!slotRef) return;
          slotRef.pendingUiApprovals.delete(approvalId);
          host.emit({
            type: "approval_resolved",
            sessionId: slotRef.sessionId,
            approvalId,
            decision,
          });
          syncSlotStatusAfterApproval(slotRef);
        },
      })
    : undefined;

  const pluginToolOpts = {
    dataSnapshots: options.dataSnapshots,
    audit: options.audit,
    approvals: options.approvals,
    grants: options.grants,
    changesets: options.changesets,
    uiBridge,
    sessionId: sessionManager.getSessionId(),
  };
  const readOnlyTools = buildReadOnlyPluginTools(
    options.operations,
    options.pluginHost,
    pluginToolOpts,
  );
  const metaTools = buildCliMetaTools(options.operations, options.pluginHost, pluginToolOpts);
  const mcpTools: ToolDefinition[] = (options.mcpHost?.listTools() ?? []).map((descriptor) => ({
    name: descriptor.toolName,
    label: descriptor.originalName,
    description: `${descriptor.description} (MCP: ${descriptor.pluginName}/${descriptor.serverName}, risk: ${descriptor.risk})`,
    parameters: descriptor.inputSchema as never,
    async execute(_toolCallId, params) {
      if (!options.mcpHost) {
        throw new Error(`MCP host unavailable for tool "${descriptor.toolName}"`);
      }
      const allowedServers = slotRef?.activeCapabilities.enabledMcpServers;
      const serverKey = `${descriptor.pluginName}/${descriptor.serverName}`;
      if (allowedServers !== undefined && !allowedServers.includes(serverKey)) {
        return {
          content: [
            {
              type: "text",
              text: `MCP server "${serverKey}" is disabled in the current session.`,
            },
          ],
          details: {
            pluginName: descriptor.pluginName,
            serverName: descriptor.serverName,
            originalName: descriptor.originalName,
            isError: true,
          },
        };
      }
      const result = await options.mcpHost.callTool(
        descriptor.toolName,
        (params ?? {}) as Record<string, unknown>,
      );
      return {
        content: result.content,
        details: {
          pluginName: descriptor.pluginName,
          serverName: descriptor.serverName,
          originalName: descriptor.originalName,
          isError: result.isError,
        },
      };
    },
  }));
  const customTools = [...readOnlyTools, ...metaTools, ...mcpTools];
  // Allow read-only discovery/query tools without spurious shell-approval modals;
  // `cli_call` writes remain strictly gated by `invokeGuardedOperation` + `uiBridge`.
  const trustedReadTools = new Set<string>([
    ...readOnlyTools.map((t) => t.name),
    "cli_catalog",
    "cli_inspect",
    "cli_preview",
    "cli_call",
  ]);

  const approval = createApprovalController({
    timeoutMs: options.approvalTimeoutMs,
    getActiveTurnId: () => slotRef?.activeTurnId || "pending",
    trustedReadTools,
    mcpHost: options.mcpHost,
    getMcpPolicy: () => options.mcpPolicy?.get() ?? { defaultMode: "always_ask" },
    onRequired: (record) => {
      if (!slotRef) return;
      host.setSlotStatus(slotRef, "waiting_approval");
      host.emit({ type: "approval_required", sessionId: slotRef.sessionId, approval: record });
      host.emitSessionUpdated(slotRef);
    },
    onResolved: (approvalId, decision) => {
      if (!slotRef) return;
      host.emit({
        type: "approval_resolved",
        sessionId: slotRef.sessionId,
        approvalId,
        decision,
      });
      syncSlotStatusAfterApproval(slotRef);
    },
  });

  const hookExtensions: ExtensionFactory[] = options.pluginHooks
    ? [
        ((pluginHooks) => {
          const sessionId = sessionManager.getSessionId();
          const cwd = options.workspaceDir;
          let sessionStartFired = false;
          const extension: ExtensionFactory = (pi) => {
            pi.on("before_agent_start", async (event) => {
              const additions: string[] = [];
              if (!sessionStartFired) {
                sessionStartFired = true;
                const started = await pluginHooks.runEvent("SessionStart", {
                  session_id: sessionId,
                  cwd,
                });
                additions.push(...started.additionalContexts);
              }
              const submitted = await pluginHooks.runEvent("UserPromptSubmit", {
                session_id: sessionId,
                cwd,
                prompt: "prompt" in event && typeof event.prompt === "string" ? event.prompt : "",
              });
              additions.push(...submitted.additionalContexts);
              if (additions.length === 0) return undefined;
              return {
                systemPrompt: `${event.systemPrompt}\n\n${additions.join("\n\n")}`,
              };
            });

            pi.on("tool_call", async (event) => {
              const result = await pluginHooks.runEvent("PreToolUse", {
                session_id: sessionId,
                cwd,
                tool_name: event.toolName,
                tool_input: event.input ?? {},
              });
              if (result.blockReason) {
                return { block: true, reason: result.blockReason };
              }
              return undefined;
            });

            pi.on("tool_result", async (event) => {
              await pluginHooks.runEvent("PostToolUse", {
                session_id: sessionId,
                cwd,
                tool_name: event.toolName,
                tool_input: event.input ?? {},
              });
            });

            pi.on("agent_end", async () => {
              await pluginHooks.runEvent("Stop", { session_id: sessionId, cwd });
            });
          };
          return extension;
        })(options.pluginHooks),
      ]
    : [];

  const resourceLoader = new DefaultResourceLoader({
    cwd: options.workspaceDir,
    agentDir: options.agentDir,
    extensionFactories: [
      approval.extension,
      ...hookExtensions,
      createClientContextExtension(options, cachedOpenUiSkillNote, () => slotRef),
    ],
    ...(options.additionalSkillPaths && options.additionalSkillPaths.length > 0
      ? { additionalSkillPaths: options.additionalSkillPaths }
      : {}),
  });
  await resourceLoader.reload();

  const isNew = !seed?.diskPath;
  const selection = initialSelection(sessionManager, isNew, options.agentDir);
  const requested = selection
    ? host.providers.resolveModel(selection.provider, selection.modelId)
    : undefined;
  const level = ThinkingLevelSchema.safeParse(selection?.thinkingLevel);
  const { session, modelFallbackMessage } = await createAgentSession({
    model: requested,
    thinkingLevel: level.success ? level.data : undefined,
    cwd: options.workspaceDir,
    agentDir: options.agentDir,
    modelRuntime: options.modelRuntime,
    resourceLoader,
    sessionManager,
    ...(customTools.length > 0 ? { customTools } : {}),
  });

  if (modelFallbackMessage) {
    logWarn(`model notice: ${modelFallbackMessage}`);
  }

  const ts = nowIso();
  const slot: SessionSlot = {
    sessionId: session.sessionId,
    selection,
    session,
    sessionManager,
    approval,
    uiBridge,
    pendingUiApprovals,
    unsubscribe: () => {},
    status: "idle",
    activeTurnId: "",
    activeTurnText: "",
    activeTurnThinking: "",
    activeTools: new Map(),
    activeCapabilities: { genui: "none" },
    inFlightReceiptIds: [],
    seenRequests: new Map(),
    queuedMessages: [],
    queueChain: Promise.resolve(),
    isMutatingQueue: false,
    createdAt: seed?.createdAt ?? ts,
    updatedAt: seed?.updatedAt ?? ts,
    lastAccessAt: Date.now(),
    customTitle: seed?.customTitle ?? sessionManager.getSessionName(),
    firstMessage: seed?.firstMessage ?? "",
    messageCount: seed?.messageCount ?? session.messages.length,
    lastTurnFailure: host.meta.get(session.sessionId).lastTurnFailure,
    diskPath: seed?.diskPath ?? sessionManager.getSessionFile() ?? undefined,
  };
  if (isNew && selection)
    bindSelection(slot, {
      ...selection,
      thinkingLevel: selection.thinkingLevel ?? session.thinkingLevel,
    });
  slotRef = slot;

  slot.unsubscribe = session.subscribe((event) => handlePiSessionEvent(host, slot, event));

  return slot;
}
