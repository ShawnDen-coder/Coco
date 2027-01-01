import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { memo, type RefObject, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { CocoLogo } from "@/components/CocoLogo";
import { InlinePluginView } from "@/components/PluginViewHost";
import {
  getOpenUILibraryVersion,
  listOpenUIComponentNamesByOwner,
  subscribeOpenUILibrary,
} from "@/genui/library";
import { TurnTools } from "@/genui/turn-previews";
import type { CocoState } from "@/hooks/useCoco";
import type { ChatMessage, ToolCallView, UiActionStateDto } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import {
  type CocoUIAction,
  type InvalidatedEntityInfo,
  MessageSegmentsView,
} from "@/renderers/BlockRegistry";
import { type MessageSegment, splitMessageSegments } from "@/renderers/splitter";
import {
  ApprovalCard,
  getToolCardRegistryVersion,
  getToolCardRenderer,
  isProcessTable,
  PinnedToolOutputCard,
  subscribeToolCardRegistry,
  ToolCard,
} from "@/renderers/ToolCardRegistry";

function buildPinnedDedupKey(tool: ToolCallView): string | null {
  const hint = tool.uiHint;
  if (!hint) return null;
  const opKey = hint.operationId ?? tool.toolName;
  let paramKey = "";
  if (hint.retryReadParams && typeof hint.retryReadParams === "object") {
    const entries = Object.entries(hint.retryReadParams).sort(([a], [b]) => a.localeCompare(b));
    paramKey = JSON.stringify(entries);
  } else {
    paramKey = tool.argsSummary.trim();
  }
  return `${opKey}:${paramKey}`;
}

/**
 * Filter pinned tool output cards so a turn does not duplicate a `dataRef` snapshot
 * already embedded in an OpenUI block, repeat identical read-only tool outputs, or
 * flash a plugin's fallback card while the model is still streaming its OpenUI block.
 * Safety-critical `recovery` and `auth` cards are always preserved immediately.
 */
export function filterUnreferencedPinnedTools(
  toolCalls: ToolCallView[] | undefined,
  segments: MessageSegment[],
  hasCustomRenderer: (operationId: string) => boolean = (opId) =>
    Boolean(getToolCardRenderer(opId)),
  getOwnerOpenUIComponents: (ownerId: string) => string[] = listOpenUIComponentNamesByOwner,
  options?: { deferPluginFallback?: boolean },
): ToolCallView[] {
  if (!toolCalls || toolCalls.length === 0) return [];
  const openuiCode = segments
    .flatMap((seg) =>
      seg.type === "block" && seg.lang.toLowerCase() === "openui" ? [seg.code] : [],
    )
    .join("\n");
  const hasExactRef = (dataRef: string): boolean => {
    const escaped = dataRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-])`).test(openuiCode);
  };
  const usesPluginOpenUIComponent = (ownerId: string | undefined): boolean => {
    if (!ownerId || !openuiCode) return false;
    const names = getOwnerOpenUIComponents(ownerId);
    return names.some((name) => new RegExp(`\\b${name}\\s*\\(`).test(openuiCode));
  };

  const kept = toolCalls.filter((tool) => {
    const hint = tool.uiHint;
    if (!hint?.pinned || isProcessTable(tool, hasCustomRenderer)) return false;
    if (hint.view === "recovery" || hint.view === "auth") return true;
    // If the Agent explicitly composed bespoke OpenUI component(s) from this plugin, avoid duplicating the fallback card.
    if (usesPluginOpenUIComponent(hint.ownerId)) return false;
    // While streaming, defer fallback cards for plugins that own composable OpenUI widgets so they never flash and disappear.
    if (
      options?.deferPluginFallback &&
      hint.ownerId &&
      getOwnerOpenUIComponents(hint.ownerId).length > 0
    ) {
      return false;
    }
    // Otherwise keep plugin-owned custom widgets visible even if the model echoed `dataRef` in generic OpenUI.
    if (
      hint.operationId &&
      tool.status !== "error" &&
      tool.outcome !== "rejected" &&
      tool.outcome !== "unknown" &&
      hasCustomRenderer(hint.operationId)
    ) {
      return true;
    }
    if (tool.dataRef && hasExactRef(tool.dataRef)) return false;
    return true;
  });

  // Deduplicate repeated identical read-only pinned tool calls (keeping the latest), never dropping recovery/auth.
  const seenKeys = new Set<string>();
  const reversed: ToolCallView[] = [];
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    const tool = kept[i];
    if (!tool) continue;
    const hint = tool.uiHint;
    if (hint?.view === "recovery" || hint?.view === "auth") {
      reversed.push(tool);
      continue;
    }
    const key = buildPinnedDedupKey(tool);
    if (key && seenKeys.has(key)) continue;
    if (key) seenKeys.add(key);
    reversed.push(tool);
  }
  return reversed.reverse();
}

const STARTER_PROMPTS = [
  "梳理我本周最重要的 3 件事",
  "帮我拆解一个前端重构计划",
  "检查当前工作区并总结进展",
];

function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="coco-surface-card mb-2 overflow-hidden rounded-xl text-footnote">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        思考过程
      </button>
      {open && (
        <pre
          data-text-selectable
          className="max-h-48 overflow-auto whitespace-pre-wrap border-t border-border/70 px-3 py-2.5 font-mono text-caption leading-relaxed text-muted-foreground"
        >
          {text}
        </pre>
      )}
    </div>
  );
}

/**
 * PopAgent-style folded summary row for completed turns so finished thinking
 * streams and tool calls stay out of the way until inspected.
 */
function TurnProcessSummary({
  thinking,
  toolCalls,
  onAction,
}: {
  thinking?: string;
  toolCalls?: ToolCallView[];
  onAction: (action: CocoUIAction) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const tools = toolCalls ?? [];
  const hasError = tools.some((t) => t.status === "error");
  const totalMs = tools.reduce((acc, t) => acc + (t.durationMs ?? 0), 0);

  const parts: string[] = [];
  if (thinking) parts.push("已思考");
  if (tools.length > 0) parts.push(`${tools.length} 次工具调用`);
  if (totalMs > 0) {
    parts.push(totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : `${totalMs}ms`);
  }

  return (
    <div className="mb-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption transition-colors cursor-pointer",
          hasError
            ? "bg-red-500/10 text-red-600 dark:text-red-300 hover:bg-red-500/15"
            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0" />
        )}
        <span className="tabular-nums">{parts.join(" · ")}</span>
      </button>

      {expanded && (
        <div className="mt-2 space-y-1.5 border-l border-border/80 pl-3">
          {thinking && <ThinkingBlock text={thinking} />}
          {tools.map((tool) => (
            <ToolCard key={tool.toolCallId} tool={tool} onAction={onAction} />
          ))}
        </div>
      )}
    </div>
  );
}

function Answer({
  tools,
  pinnedTools,
  ...props
}: React.ComponentProps<typeof MessageSegmentsView> & {
  tools?: ToolCallView[];
  pinnedTools: ToolCallView[];
}) {
  const { messageId, onAction } = props;
  const dispatch = useCallback(
    (action: CocoUIAction) =>
      onAction(
        action.layer === "local" && action.type === "open_view" ? { ...action, messageId } : action,
      ),
    [onAction, messageId],
  );
  if (!props.segments.length && !pinnedTools.length) return null;
  return (
    <TurnTools.Provider value={tools}>
      <div data-text-selectable>
        <MessageSegmentsView
          {...props}
          onAction={dispatch}
          pinned={pinnedTools.map((tool) => (
            <PinnedToolOutputCard
              key={`pin-${tool.toolCallId}`}
              tool={tool}
              onAction={props.onAction}
            />
          ))}
        />
        <InlinePluginView messageId={props.messageId} onAction={props.onAction} />
      </div>
    </TurnTools.Provider>
  );
}

const CompletedMessageRow = memo(function CompletedMessageRow({
  msg,
  occurrence,
  sessionId,
  foldCompletedTurns,
  actionStates,
  invalidatedEntities,
  onAction,
}: {
  msg: ChatMessage;
  occurrence: number;
  sessionId: string;
  foldCompletedTurns: boolean;
  actionStates: Record<string, UiActionStateDto>;
  invalidatedEntities: Record<string, InvalidatedEntityInfo>;
  onAction: (action: CocoUIAction) => void;
}) {
  const registryVersion = useSyncExternalStore(
    subscribeToolCardRegistry,
    getToolCardRegistryVersion,
    getToolCardRegistryVersion,
  );
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  const segments = useMemo(
    () => (msg.role === "assistant" && msg.text ? splitMessageSegments(msg.text) : []),
    [msg.role, msg.text],
  );
  const pinnedTools = useMemo(() => {
    void registryVersion;
    void libraryVersion;
    return filterUnreferencedPinnedTools(msg.toolCalls, segments);
  }, [msg.toolCalls, segments, registryVersion, libraryVersion]);

  if (msg.role === "user") {
    return (
      <div className="flex justify-end">
        <div
          data-text-selectable
          className="coco-user-bubble max-w-[78%] rounded-xl px-3.5 py-2 text-body leading-reading tracking-reading"
        >
          {msg.uiAction && (
            <div className="mb-1 text-caption text-muted-foreground">
              动作回执：{msg.uiAction.label ?? msg.uiAction.actionType}
            </div>
          )}
          <div className="whitespace-pre-wrap break-words">{msg.text}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0">
      {(msg.thinking || (msg.toolCalls && msg.toolCalls.length > 0)) &&
        (foldCompletedTurns ? (
          <TurnProcessSummary
            thinking={msg.thinking}
            toolCalls={msg.toolCalls}
            onAction={onAction}
          />
        ) : (
          <div className="mb-2 space-y-1.5">
            {msg.thinking && <ThinkingBlock text={msg.thinking} />}
            {msg.toolCalls?.map((tool) => (
              <ToolCard key={tool.toolCallId} tool={tool} onAction={onAction} />
            ))}
          </div>
        ))}
      <Answer
        tools={msg.toolCalls}
        pinnedTools={pinnedTools}
        messageId={msg.id}
        occurrence={occurrence}
        segments={segments}
        sessionId={sessionId}
        actionStates={actionStates}
        invalidatedEntities={invalidatedEntities}
        onAction={onAction}
      />
    </div>
  );
});

export function MessageTranscript({
  state,
  isRunning,
  fullWidth,
  foldCompletedTurns,
  bottomPaddingPx = 120,
  scrollContainerRef,
  endRef,
  onScroll,
  onAction,
  onResolveApproval,
  onContinueAfterRestart,
}: {
  state: CocoState;
  isRunning: boolean;
  fullWidth: boolean;
  foldCompletedTurns: boolean;
  bottomPaddingPx?: number;
  scrollContainerRef: RefObject<HTMLElement | null>;
  endRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onAction: (action: CocoUIAction) => void;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onContinueAfterRestart: () => void;
}) {
  const registryVersion = useSyncExternalStore(
    subscribeToolCardRegistry,
    getToolCardRegistryVersion,
    getToolCardRegistryVersion,
  );
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  // Pi reloads can replace ephemeral turn ids. Distinguish repeated identical answers
  // without deriving identity from a mutable table row or user edits.
  const occurrences = useMemo(() => {
    const counts = new Map<string, number>();
    return state.messages.map((msg) => {
      if (msg.role !== "assistant") return 0;
      const occurrence = counts.get(msg.text) ?? 0;
      counts.set(msg.text, occurrence + 1);
      return occurrence;
    });
  }, [state.messages]);
  const activeSegments = useMemo(
    () => (state.activeTurnText ? splitMessageSegments(state.activeTurnText) : []),
    [state.activeTurnText],
  );
  const activePinnedTools = useMemo(() => {
    void registryVersion;
    void libraryVersion;
    return filterUnreferencedPinnedTools(state.activeTools, activeSegments, undefined, undefined, {
      deferPluginFallback: isRunning,
    });
  }, [state.activeTools, activeSegments, isRunning, registryVersion, libraryVersion]);

  return (
    <main
      ref={scrollContainerRef}
      onScroll={onScroll}
      style={{ paddingBottom: `${bottomPaddingPx}px` }}
      className="min-h-0 flex-1 overflow-y-auto px-4 pt-14 sm:px-8"
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-5",
          fullWidth ? "coco-measure-wide" : "coco-measure",
        )}
      >
        {state.messages.length === 0 && !isRunning && state.pendingApprovals.length === 0 && (
          <div className="flex flex-col items-center justify-center py-28 text-center">
            <CocoLogo size={84} interactive className="mb-4" />
            <h1 className="coco-welcome-title text-foreground">有什么可以帮你？</h1>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => onAction({ layer: "local", type: "prefill_input", text: prompt })}
                  className="coco-surface-card rounded-full px-3.5 py-2 text-subheadline text-foreground/85 transition-colors hover:bg-muted hover:text-foreground active:scale-[0.98] md:py-1.5 md:text-footnote cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {state.messages.map((msg, index) => (
          <CompletedMessageRow
            key={msg.id}
            msg={msg}
            occurrence={occurrences[index] ?? 0}
            sessionId={state.sessionId}
            foldCompletedTurns={foldCompletedTurns}
            actionStates={state.uiActionStates}
            invalidatedEntities={state.invalidatedEntities}
            onAction={onAction}
          />
        ))}

        {(isRunning ||
          state.activeTurnText ||
          state.activeTools.length > 0 ||
          state.pendingApprovals.length > 0) && (
          <div className="min-w-0">
            {state.activeTurnThinking && <ThinkingBlock text={state.activeTurnThinking} />}
            {state.activeTools.map((tool) => (
              <ToolCard key={tool.toolCallId} tool={tool} onAction={onAction} />
            ))}
            {state.pendingApprovals.map((approval) => (
              <ApprovalCard
                key={approval.approvalId}
                approval={approval}
                onDecision={onResolveApproval}
              />
            ))}
            <Answer
              tools={state.activeTools}
              pinnedTools={activePinnedTools}
              messageId={state.activeTurnId || "active-turn"}
              segments={activeSegments}
              sessionId={state.sessionId}
              isTurnStreaming={isRunning}
              actionStates={state.uiActionStates}
              invalidatedEntities={state.invalidatedEntities}
              onAction={onAction}
            />
            {state.status === "running" && !state.activeTurnText && (
              <div className="inline-flex items-center gap-2 text-footnote text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-indicator animate-pulse" />
                {state.startingSince ? "正在启动..." : "正在思考..."}
              </div>
            )}
          </div>
        )}

        {state.lastTurnFailure && !isRunning && (
          <div className="coco-surface-card flex items-center justify-between gap-3 rounded-xl border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-footnote text-amber-700 dark:text-amber-300">
            <span data-text-selectable className="min-w-0 flex-1 break-words">
              {state.lastTurnFailure.message}
            </span>
            {state.lastTurnFailure.reason === "interrupted_by_restart" && (
              <button
                type="button"
                onClick={onContinueAfterRestart}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 text-caption font-medium text-amber-800 transition-colors hover:bg-amber-500/30 dark:text-amber-200 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                继续
              </button>
            )}
          </div>
        )}

        <div ref={endRef} />
      </div>
    </main>
  );
}
