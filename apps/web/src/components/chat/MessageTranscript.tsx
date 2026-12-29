import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { type RefObject, useState } from "react";
import type { CocoState } from "@/hooks/useCoco";
import type { ToolCallView } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { type CocoUIAction, MessageSegmentsView } from "@/renderers/BlockRegistry";
import { splitMessageSegments } from "@/renderers/splitter";
import { ApprovalCard, ToolCard } from "@/renderers/ToolCardRegistry";

const STARTER_PROMPTS = [
  "梳理我本周最重要的 3 件事",
  "帮我拆解一个前端重构计划",
  "检查当前工作区并总结进展",
];

function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="coco-surface-card mb-2 overflow-hidden rounded-xl text-[12px]">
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
          className="max-h-48 overflow-auto whitespace-pre-wrap border-t border-border/70 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground"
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
}: {
  thinking?: string;
  toolCalls?: ToolCallView[];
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
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] transition-colors cursor-pointer",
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
            <ToolCard key={tool.toolCallId} tool={tool} />
          ))}
        </div>
      )}
    </div>
  );
}

export function MessageTranscript({
  state,
  isRunning,
  fullWidth,
  foldCompletedTurns,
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
  scrollContainerRef: RefObject<HTMLElement | null>;
  endRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onAction: (action: CocoUIAction) => void;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onContinueAfterRestart: () => void;
}) {
  return (
    <main
      ref={scrollContainerRef}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-36 sm:px-6"
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-6",
          fullWidth ? "coco-measure-wide" : "coco-measure",
        )}
      >
        {state.messages.length === 0 && !isRunning && (
          <div className="flex flex-col items-center justify-center py-28 text-center">
            <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.025em] text-foreground">
              有什么可以帮你？
            </h1>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => onAction({ layer: "local", type: "prefill_input", text: prompt })}
                  className="coco-surface-card rounded-full px-3.5 py-2 text-[13px] text-foreground/85 transition-colors hover:bg-muted hover:text-foreground active:scale-[0.98] md:py-1.5 md:text-[12px] cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {state.messages.map((msg) =>
          msg.role === "user" ? (
            <div key={msg.id} className="flex justify-end">
              <div
                data-text-selectable
                className="coco-user-bubble max-w-[80%] rounded-2xl rounded-br-md px-4 py-2.5 text-[14px] leading-relaxed"
              >
                {msg.uiAction && (
                  <div className="mb-1 text-[11px] text-muted-foreground">
                    动作回执：{msg.uiAction.label ?? msg.uiAction.actionType}
                  </div>
                )}
                <div className="whitespace-pre-wrap break-words">{msg.text}</div>
              </div>
            </div>
          ) : (
            <div key={msg.id} className="min-w-0">
              {(msg.thinking || (msg.toolCalls && msg.toolCalls.length > 0)) &&
                (foldCompletedTurns ? (
                  <TurnProcessSummary thinking={msg.thinking} toolCalls={msg.toolCalls} />
                ) : (
                  <div className="mb-2 space-y-1.5">
                    {msg.thinking && <ThinkingBlock text={msg.thinking} />}
                    {msg.toolCalls?.map((tool) => (
                      <ToolCard key={tool.toolCallId} tool={tool} />
                    ))}
                  </div>
                ))}
              {msg.text && (
                <div data-text-selectable>
                  <MessageSegmentsView
                    messageId={msg.id}
                    segments={splitMessageSegments(msg.text)}
                    sessionId={state.sessionId}
                    isTurnStreaming={isRunning}
                    actionStates={state.uiActionStates}
                    invalidatedEntities={state.invalidatedEntities}
                    onAction={onAction}
                  />
                </div>
              )}
            </div>
          ),
        )}

        {(isRunning || state.activeTurnText || state.activeTools.length > 0) && (
          <div className="min-w-0">
            {state.activeTurnThinking && <ThinkingBlock text={state.activeTurnThinking} />}
            {state.activeTools.map((tool) => (
              <ToolCard key={tool.toolCallId} tool={tool} />
            ))}
            {state.pendingApprovals.map((approval) => (
              <ApprovalCard
                key={approval.approvalId}
                approval={approval}
                onDecision={onResolveApproval}
              />
            ))}
            {state.activeTurnText && (
              <div data-text-selectable>
                <MessageSegmentsView
                  messageId={state.activeTurnId || "active-turn"}
                  segments={splitMessageSegments(state.activeTurnText)}
                  sessionId={state.sessionId}
                  isTurnStreaming={isRunning}
                  actionStates={state.uiActionStates}
                  invalidatedEntities={state.invalidatedEntities}
                  onAction={onAction}
                />
              </div>
            )}
            {state.status === "running" && !state.activeTurnText && (
              <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-indicator animate-pulse" />
                {state.startingSince ? "正在启动..." : "正在思考..."}
              </div>
            )}
          </div>
        )}

        {state.lastTurnFailure && !isRunning && (
          <div className="coco-surface-card flex items-center justify-between gap-3 rounded-xl border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
            <span className="min-w-0 flex-1">{state.lastTurnFailure.message}</span>
            {state.lastTurnFailure.reason === "interrupted_by_restart" && (
              <button
                type="button"
                onClick={onContinueAfterRestart}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/30 dark:text-amber-200 cursor-pointer"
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
