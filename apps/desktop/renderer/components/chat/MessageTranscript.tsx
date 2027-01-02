import { AlertCircle, CheckCircle2, RotateCcw, Undo2 } from "lucide-react";
import { memo, type RefObject, useCallback, useMemo, useSyncExternalStore } from "react";
import { CocoLogo } from "@/components/CocoLogo";
import { CollapsibleUserText } from "@/components/chat/CollapsibleUserText";
import { MessageActions } from "@/components/chat/MessageActions";
import {
  extractLatestPlan,
  filterVisibleToolCalls,
  PlanCard,
  ThinkingBlock,
  TurnProcessSummary,
} from "@/components/chat/TurnActivity";
import { InlinePluginView } from "@/components/PluginViewHost";
import {
  getOpenUILibraryVersion,
  listOpenUIComponentNamesByOwner,
  subscribeOpenUILibrary,
} from "@/genui/library";
import { TurnTools } from "@/genui/turn-previews";
import type { CocoState } from "@/hooks/useCoco";
import type {
  ApprovalRecord,
  ChatMessage,
  MessageQuote,
  ToolCallView,
  UiActionStateDto,
} from "@/lib/orpc";
import { formatMessageFullTimestamp, formatMessageTimestamp } from "@/lib/presentation";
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
export type PinnedToolDecisionStatus =
  | "kept"
  | "kept_safety"
  | "kept_custom_renderer"
  | "no_pinned_hint"
  | "folded_process_table"
  | "deferred_streaming"
  | "suppressed_by_widget"
  | "suppressed_by_data_ref"
  | "deduped";

export interface PinnedToolDecision {
  toolCallId: string;
  toolName: string;
  operationId?: string;
  dataRef?: string;
  view?: string;
  status: PinnedToolDecisionStatus;
  reason: string;
}

/**
 * Filter pinned tool output cards and explain every keep/suppress decision so
 * runtime rendering and `CocoGenUIDevtools` always share the exact same logic.
 * Safety-critical `recovery` and `auth` cards are always preserved immediately.
 */
export function composePinnedTools(
  toolCalls: ToolCallView[] | undefined,
  segments: MessageSegment[],
  hasCustomRenderer: (operationId: string) => boolean = (opId) =>
    Boolean(getToolCardRenderer(opId)),
  getOwnerOpenUIComponents: (ownerId: string) => string[] = listOpenUIComponentNamesByOwner,
  options?: { deferPluginFallback?: boolean },
): { kept: ToolCallView[]; decisions: PinnedToolDecision[] } {
  if (!toolCalls || toolCalls.length === 0) return { kept: [], decisions: [] };
  const openuiCode = segments
    .flatMap((seg) =>
      seg.type === "block" && seg.closed && seg.lang.toLowerCase() === "openui" ? [seg.code] : [],
    )
    .join("\n");
  const hasExactRef = (dataRef: string): boolean => {
    const escaped = dataRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-])`).test(openuiCode);
  };
  const calls = new Set(
    Array.from(
      openuiCode.replace(/"(?:[^"\\]|\\.)*"/g, "").matchAll(/\b([A-Z][A-Za-z0-9]+)\s*\(/g),
      (match) => match[1],
    ),
  );
  function widgetsFor(hint: NonNullable<ToolCallView["uiHint"]>) {
    if (!hint.ownerId || !hint.answerWidgets?.length) return [];
    const installed = getOwnerOpenUIComponents(hint.ownerId);
    return hint.answerWidgets.filter((name) => installed.includes(name));
  }

  const decisionById = new Map<string, PinnedToolDecision>();
  const setDecision = (tool: ToolCallView, status: PinnedToolDecisionStatus, reason: string) => {
    decisionById.set(tool.toolCallId, {
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      operationId: tool.uiHint?.operationId,
      dataRef: tool.dataRef,
      view: tool.uiHint?.view,
      status,
      reason,
    });
  };

  const kept = toolCalls.filter((tool) => {
    const hint = tool.uiHint;
    if (!hint?.pinned) {
      setDecision(tool, "no_pinned_hint", "未标记 uiHint.pinned");
      return false;
    }
    if (isProcessTable(tool, hasCustomRenderer)) {
      setDecision(tool, "folded_process_table", "通用查询表默认折叠在过程调用下");
      return false;
    }
    if (hint.view === "recovery" || hint.view === "auth") {
      setDecision(tool, "kept_safety", `${hint.view} 安全/认证卡片强制保留`);
      return true;
    }
    // An unrelated entry from the same plugin (e.g. a creation form) does not
    // render this result. Old receipts without an association keep their fallback.
    const widgets =
      tool.status === "completed" && tool.outcome === "confirmed" ? widgetsFor(hint) : [];
    if (options?.deferPluginFallback && widgets.length) {
      setDecision(
        tool,
        "deferred_streaming",
        `流式生成中暂缓插件兜底（候选 widget: ${widgets.join(", ")}）`,
      );
      return false;
    }
    // A component can read the latest matching snapshot. It is not evidence
    // that it also showed every other query for the same operation.
    const matchedWidget = widgets.find((name) => calls.has(name));
    if (
      matchedWidget &&
      !toolCalls.some(
        (other) =>
          other !== tool &&
          other.dataRef !== tool.dataRef &&
          other.status === "completed" &&
          other.outcome === "confirmed" &&
          other.uiHint?.operationId === hint.operationId,
      )
    ) {
      setDecision(tool, "suppressed_by_widget", `被 OpenUI 部件 ${matchedWidget} 覆盖`);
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
      setDecision(tool, "kept_custom_renderer", `命中自定义工具卡渲染器 ${hint.operationId}`);
      return true;
    }
    if (tool.dataRef && hasExactRef(tool.dataRef)) {
      setDecision(tool, "suppressed_by_data_ref", `OpenUI 文本中已引用 ${tool.dataRef}`);
      return false;
    }
    setDecision(tool, "kept", "保留为回答下方 Pinned 兜底卡片");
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
    if (key && seenKeys.has(key)) {
      setDecision(tool, "deduped", `同参数重复查询已去重 (${key})`);
      continue;
    }
    if (key) seenKeys.add(key);
    reversed.push(tool);
  }
  const finalKept = reversed.reverse();
  const decisions = toolCalls
    .map((tool) => decisionById.get(tool.toolCallId))
    .filter((entry): entry is PinnedToolDecision => Boolean(entry));
  return { kept: finalKept, decisions };
}

export function filterUnreferencedPinnedTools(
  toolCalls: ToolCallView[] | undefined,
  segments: MessageSegment[],
  hasCustomRenderer: (operationId: string) => boolean = (opId) =>
    Boolean(getToolCardRenderer(opId)),
  getOwnerOpenUIComponents: (ownerId: string) => string[] = listOpenUIComponentNamesByOwner,
  options?: { deferPluginFallback?: boolean },
): ToolCallView[] {
  return composePinnedTools(
    toolCalls,
    segments,
    hasCustomRenderer,
    getOwnerOpenUIComponents,
    options,
  ).kept;
}

const STARTER_PROMPTS = [
  "梳理我本周最重要的 3 件事",
  "帮我拆解一个前端重构计划",
  "检查当前工作区并总结进展",
];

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

function MessageQuotesList({
  quotes,
  onScrollToMessage,
}: {
  quotes: readonly MessageQuote[];
  onScrollToMessage?: (messageId: string) => void;
}) {
  return (
    <div className="mb-1.5 space-y-1">
      {quotes.map((quote) => (
        <button
          key={quote.id}
          type="button"
          onClick={() => onScrollToMessage?.(quote.sourceMessageId)}
          title="点击跳转到原消息"
          className="flex w-full items-start gap-1.5 rounded-lg border-l-2 border-border bg-background/45 px-2 py-1 text-left text-caption text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground cursor-pointer"
        >
          <span className="line-clamp-2 min-w-0 flex-1 break-words">{quote.text}</span>
        </button>
      ))}
    </div>
  );
}

const CompletedMessageRow = memo(function CompletedMessageRow({
  msg,
  messages,
  sessionId,
  foldCompletedTurns,
  isPinned,
  isHighlighted,
  isRunning,
  actionStates,
  invalidatedEntities,
  onAction,
  onTogglePinMessage,
  onQuoteMessage,
  onScrollToMessage,
  onFork,
}: {
  msg: ChatMessage;
  messages: readonly ChatMessage[];
  sessionId: string;
  foldCompletedTurns: boolean;
  isPinned: boolean;
  isHighlighted: boolean;
  isRunning: boolean;
  actionStates: Record<string, UiActionStateDto>;
  invalidatedEntities: Record<string, InvalidatedEntityInfo>;
  onAction: (action: CocoUIAction) => void;
  onTogglePinMessage?: (messageId: string, pin: boolean) => void;
  onQuoteMessage?: (msg: ChatMessage) => void;
  onScrollToMessage?: (messageId: string) => void;
  onFork?: (
    messageId: string,
    mode: "branch" | "text",
    options?: { beforeMessage?: boolean; prefillUserText?: string },
  ) => void;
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
  const planSteps = useMemo(() => extractLatestPlan(msg.toolCalls), [msg.toolCalls]);
  const visibleTools = useMemo(() => filterVisibleToolCalls(msg.toolCalls), [msg.toolCalls]);

  if (msg.role === "user") {
    const userClock = formatMessageTimestamp(msg.timestamp);
    const userFullTime = formatMessageFullTimestamp(msg.timestamp);
    return (
      <div
        className={cn(
          "group/msg flex flex-col items-end rounded-xl transition-colors duration-300",
          isHighlighted && "bg-indicator/10 ring-1 ring-indicator/35 p-1.5 -m-1.5",
        )}
        data-ui-message-id={msg.id}
        data-ui-role="user"
      >
        {userClock && (
          <div className="mb-1 flex items-center gap-1 text-caption text-muted-foreground/75 tabular-nums select-none">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-progress/85" aria-hidden="true" />
            <time dateTime={msg.timestamp} title={userFullTime} className="whitespace-nowrap">
              {userClock}
            </time>
          </div>
        )}
        <div
          data-text-selectable
          className="coco-user-bubble max-w-[78%] rounded-xl px-3.5 py-2 text-body leading-reading tracking-reading"
        >
          {msg.uiAction && (
            <div className="mb-1 text-caption text-muted-foreground">
              动作回执：{msg.uiAction.label ?? msg.uiAction.actionType}
            </div>
          )}
          {msg.quotes && msg.quotes.length > 0 && (
            <MessageQuotesList quotes={msg.quotes} onScrollToMessage={onScrollToMessage} />
          )}
          <CollapsibleUserText text={msg.text} />
        </div>
        {onTogglePinMessage && (
          <MessageActions
            msg={msg}
            messages={messages}
            isPinned={isPinned}
            isRunning={isRunning}
            onTogglePin={onTogglePinMessage}
            onQuoteMessage={onQuoteMessage}
            onFork={onFork}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group/msg min-w-0 rounded-xl transition-colors duration-300",
        isHighlighted && "bg-indicator/10 ring-1 ring-indicator/35 p-1.5 -m-1.5",
      )}
      data-ui-message-id={msg.id}
      data-ui-role="assistant"
    >
      {planSteps && <PlanCard steps={planSteps} defaultOpen={!foldCompletedTurns} />}
      {(msg.thinking || visibleTools.length > 0) &&
        (foldCompletedTurns ? (
          <TurnProcessSummary
            thinking={msg.thinking}
            toolCalls={msg.toolCalls}
            planSteps={planSteps}
            onAction={onAction}
          />
        ) : (
          <div className="mb-2 space-y-1.5">
            {msg.thinking && <ThinkingBlock text={msg.thinking} />}
            {visibleTools.map((tool) => (
              <ToolCard key={tool.toolCallId} tool={tool} onAction={onAction} />
            ))}
          </div>
        ))}
      <Answer
        tools={msg.toolCalls}
        pinnedTools={pinnedTools}
        messageId={msg.id}
        segments={segments}
        sessionId={sessionId}
        actionStates={actionStates}
        invalidatedEntities={invalidatedEntities}
        onAction={onAction}
      />
      <MessageActions
        msg={msg}
        messages={messages}
        isPinned={isPinned}
        isRunning={isRunning}
        onTogglePin={onTogglePinMessage}
        onQuoteMessage={onQuoteMessage}
        onFork={onFork}
      />
    </div>
  );
});

export function MessageTranscript({
  state,
  isRunning,
  fullWidth,
  foldCompletedTurns,
  topPaddingPx = 56,
  bottomPaddingPx = 120,
  highlightedMessageId,
  scrollContainerRef,
  endRef,
  onScroll,
  onAction,
  onResolveApproval,
  onEditScheduleDraft,
  onContinueAfterRestart,
  onRetryLastFailed,
  onEditLastFailed,
  onTogglePinMessage,
  onQuoteMessage,
  onScrollToMessage,
  onFork,
}: {
  state: CocoState;
  isRunning: boolean;
  fullWidth: boolean;
  foldCompletedTurns: boolean;
  topPaddingPx?: number;
  bottomPaddingPx?: number;
  highlightedMessageId?: string | null;
  scrollContainerRef: RefObject<HTMLElement | null>;
  endRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onAction: (action: CocoUIAction) => void;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onEditScheduleDraft?: (approval: ApprovalRecord) => void;
  onContinueAfterRestart: () => void;
  onRetryLastFailed?: () => void;
  onEditLastFailed?: () => void;
  onTogglePinMessage?: (messageId: string, pin: boolean) => void;
  onQuoteMessage?: (msg: ChatMessage) => void;
  onScrollToMessage?: (messageId: string) => void;
  onFork?: (
    messageId: string,
    mode: "branch" | "text",
    options?: { beforeMessage?: boolean; prefillUserText?: string },
  ) => void;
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
  const activePlanSteps = useMemo(() => extractLatestPlan(state.activeTools), [state.activeTools]);
  const activeVisibleTools = useMemo(
    () => filterVisibleToolCalls(state.activeTools),
    [state.activeTools],
  );
  const activeStatusLabel =
    state.status === "waiting_approval"
      ? "等待审批"
      : state.startingSince
        ? "正在启动…"
        : activePlanSteps || activeVisibleTools.length > 0 || state.activeTurnThinking
          ? "工作中"
          : !state.activeTurnText
            ? "正在思考…"
            : undefined;

  return (
    <main
      ref={scrollContainerRef}
      onScroll={onScroll}
      style={{ paddingTop: `${topPaddingPx}px`, paddingBottom: `${bottomPaddingPx}px` }}
      className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-8"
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

        {state.messages.map((msg) => (
          <CompletedMessageRow
            key={msg.id}
            msg={msg}
            messages={state.messages}
            sessionId={state.sessionId}
            foldCompletedTurns={foldCompletedTurns}
            isPinned={Boolean(
              state.pinnedHistoryId &&
                (state.pinnedHistoryId === msg.id || state.pinnedHistoryId === msg.leafEntryId),
            )}
            isHighlighted={highlightedMessageId === msg.id}
            isRunning={isRunning}
            actionStates={state.uiActionStates}
            invalidatedEntities={state.invalidatedEntities}
            onAction={onAction}
            onTogglePinMessage={onTogglePinMessage}
            onQuoteMessage={onQuoteMessage}
            onScrollToMessage={onScrollToMessage}
            onFork={onFork}
          />
        ))}

        {(isRunning ||
          state.activeTurnText ||
          state.activeTools.length > 0 ||
          state.pendingApprovals.length > 0) && (
          <div
            className="min-w-0"
            data-ui-message-id={state.activeTurnId || "active-turn"}
            data-ui-role="assistant"
          >
            {activePlanSteps && <PlanCard steps={activePlanSteps} defaultOpen={true} />}
            {(state.activeTurnThinking || activeVisibleTools.length > 0 || activeStatusLabel) && (
              <TurnProcessSummary
                thinking={state.activeTurnThinking}
                toolCalls={state.activeTools}
                planSteps={activePlanSteps}
                isRunning={isRunning}
                startedAt={state.activeTurnStartedAt}
                statusLabel={activeStatusLabel}
                onAction={onAction}
              />
            )}
            {state.pendingApprovals.map((approval) => (
              <ApprovalCard
                key={approval.approvalId}
                approval={approval}
                onDecision={onResolveApproval}
                onEditScheduleDraft={onEditScheduleDraft}
              />
            ))}
            <Answer
              tools={state.activeTools}
              pinnedTools={activePinnedTools}
              messageId={state.activeTurnId || "active-turn"}
              segments={activeSegments}
              sessionId={state.sessionId}
              isTurnStreaming={true}
              actionStates={state.uiActionStates}
              invalidatedEntities={state.invalidatedEntities}
              onAction={onAction}
            />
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
            {state.lastTurnFailure.reason !== "interrupted_by_restart" && (
              <div className="flex shrink-0 items-center gap-1.5">
                {onEditLastFailed && (
                  <button
                    type="button"
                    onClick={onEditLastFailed}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-caption font-medium text-amber-800 transition-colors hover:bg-amber-500/25 dark:text-amber-200 cursor-pointer"
                  >
                    <Undo2 className="h-3 w-3" />
                    返回编辑
                  </button>
                )}
                {onRetryLastFailed && (
                  <button
                    type="button"
                    onClick={onRetryLastFailed}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-500/25 px-2.5 py-1 text-caption font-medium text-amber-900 transition-colors hover:bg-amber-500/35 dark:text-amber-100 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    重试
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!state.lastTurnFailure && state.lastTurnAttention && !isRunning && (
          <div className="coco-surface-card flex items-center gap-2.5 rounded-xl border-warning/30 bg-warning/10 px-3.5 py-2.5 text-footnote text-warning-foreground">
            <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span data-text-selectable className="min-w-0 flex-1 break-words">
              {state.lastTurnAttention.kind === "blocked" ? "任务受阻：" : ""}
              {state.lastTurnAttention.message}
            </span>
          </div>
        )}

        <div ref={endRef} />
      </div>
    </main>
  );
}
