import {
  ChevronDown,
  ChevronRight,
  KeyRound,
  LogOut,
  Paperclip,
  RotateCcw,
  Send,
  Square,
  X,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { ProvidersModal } from "@/components/ProvidersModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CocoState } from "@/hooks/useCoco";
import { createActionDispatcher } from "@/lib/actions";
import { getErrorMessage } from "@/lib/errors";
import type { AttachmentRef, UiActionPayload } from "@/lib/orpc";
import { MessageSegmentsView } from "@/renderers/BlockRegistry";
import { splitMessageSegments } from "@/renderers/splitter";
import { ApprovalCard, ToolCard } from "@/renderers/ToolCardRegistry";

function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2 rounded-lg border border-border/70 bg-muted/30 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        思考过程
      </button>
      {open && (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap border-t border-border/60 px-2.5 py-2 font-mono text-[11px] text-muted-foreground">
          {text}
        </pre>
      )}
    </div>
  );
}

export function ChatView({
  state,
  onSend,
  onStop,
  onReset,
  onSelectModel,
  onResolveApproval,
  onSubmitUiAction,
  onUploadFile,
  onRefresh,
  onLogout,
}: {
  state: CocoState;
  onSend: (
    text: string,
    options?: { mode?: "auto" | "steer" | "follow_up"; attachments?: AttachmentRef[] },
  ) => Promise<void>;
  onStop: () => Promise<void>;
  onReset: () => Promise<void>;
  onSelectModel: (provider: "deepseek", modelId: string) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onSubmitUiAction: (payload: UiActionPayload) => Promise<void>;
  onUploadFile: (file: File) => Promise<AttachmentRef>;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [providersOpen, setProvidersOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const pinnedToBottomRef = useRef(true);
  const endRef = useRef<HTMLDivElement>(null);

  const isRunning = state.status === "running" || state.status === "waiting_approval";

  const dispatchAction = useMemo(
    () =>
      createActionDispatcher({
        onPrefillInput: (text) => setInput(text),
        onAgentAction: async (action) => {
          await onSubmitUiAction({
            id: action.id,
            actionType: action.actionType,
            label: action.label,
            params: action.params,
            formState: action.formState,
          });
        },
      }),
    [onSubmitUiAction],
  );

  const scrollKey = `${state.messages.length}:${state.activeTurnText.length}:${state.pendingApprovals.length}`;
  useEffect(() => {
    if (scrollKey && pinnedToBottomRef.current) {
      endRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [scrollKey]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    pinnedToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onSend(trimmed, {
        mode: isRunning ? "steer" : "auto",
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      setInput("");
      setAttachments([]);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleFileChange = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setUploading(true);
    try {
      const uploaded: AttachmentRef[] = [];
      for (const file of Array.from(fileList)) {
        uploaded.push(await onUploadFile(file));
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setUploadError(getErrorMessage(err, "上传失败"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleReset = async () => {
    if (!window.confirm("归档当前对话并开启干净的新主会话？（MEMORY.md 长期记忆会保留）")) {
      return;
    }
    await onReset();
  };

  const activeModelValue = state.activeModel
    ? `${state.activeModel.provider}::${state.activeModel.modelId}`
    : "";

  const statusTone =
    state.status === "waiting_approval"
      ? "warning"
      : state.status === "running"
        ? "info"
        : "success";
  const statusLabel =
    state.status === "waiting_approval" ? "待审批" : state.status === "running" ? "运行中" : "空闲";

  return (
    <div className="flex h-dvh flex-col bg-background">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
            C
          </div>
          <span className="font-semibold tracking-tight">Coco</span>
          <Badge tone={statusTone}>{statusLabel}</Badge>
          {!state.connected && <Badge tone="warning">重连中...</Badge>}
        </div>

        <div className="flex items-center gap-2">
          {(() => {
            const configuredModels = state.models.filter((m) => m.configured);
            const displayModels = configuredModels.length > 0 ? configuredModels : [];
            if (displayModels.length === 0) {
              return (
                <button
                  type="button"
                  onClick={() => setProvidersOpen(true)}
                  className="cursor-pointer"
                >
                  <Badge tone="warning">配置 DeepSeek Key</Badge>
                </button>
              );
            }
            return (
              <select
                value={activeModelValue}
                onChange={(e) => {
                  const [provider, modelId] = e.target.value.split("::");
                  if (provider === "deepseek" && modelId) {
                    void onSelectModel(provider, modelId);
                  }
                }}
                aria-label="选择模型"
                className="h-8 max-w-44 rounded-md border border-border bg-card px-2 text-xs text-foreground sm:max-w-60"
              >
                {!activeModelValue && <option value="">选择模型</option>}
                {displayModels.map((m) => (
                  <option key={`${m.provider}::${m.modelId}`} value={`${m.provider}::${m.modelId}`}>
                    {m.provider} / {m.label}
                  </option>
                ))}
              </select>
            );
          })()}
          <Button
            variant="ghost"
            size="icon"
            title="配置 DeepSeek API Key"
            onClick={() => setProvidersOpen(true)}
          >
            <KeyRound className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="归档并新开主会话"
            onClick={() => void handleReset()}
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
          {state.authRequired && (
            <Button variant="ghost" size="icon" title="退出登录" onClick={() => void onLogout()}>
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>
      </header>

      {/* Error banner */}
      {(state.error || uploadError) && (
        <div className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-400">
          {state.error || uploadError}
        </div>
      )}

      {/* Messages */}
      <main
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {state.messages.length === 0 && !isRunning && (
            <div className="py-16 text-center">
              <div className="mb-2 text-lg font-medium">你好，我是 Coco</div>
              <p className="text-sm text-muted-foreground">
                基于 Pi 的单一常驻个人助理。直接发送消息开始对话。
              </p>
            </div>
          )}

          {state.messages.map((msg) =>
            msg.role === "user" ? (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">
                  {msg.uiAction && (
                    <div className="mb-1 text-[10px] opacity-75">
                      动作回执：{msg.uiAction.label ?? msg.uiAction.actionType}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                </div>
              </div>
            ) : (
              <div key={msg.id} className="min-w-0">
                {msg.thinking && <ThinkingBlock text={msg.thinking} />}
                {msg.toolCalls?.map((tool) => (
                  <ToolCard key={tool.toolCallId} tool={tool} />
                ))}
                {msg.text && (
                  <MessageSegmentsView
                    messageId={msg.id}
                    segments={splitMessageSegments(msg.text)}
                    onAction={(action) => void dispatchAction(action)}
                  />
                )}
              </div>
            ),
          )}

          {/* Active streaming turn */}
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
                <MessageSegmentsView
                  messageId={state.activeTurnId || "active-turn"}
                  segments={splitMessageSegments(state.activeTurnText)}
                  onAction={(action) => void dispatchAction(action)}
                />
              )}
              {state.status === "running" && !state.activeTurnText && (
                <div className="text-xs text-muted-foreground">正在思考...</div>
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>
      </main>

      {/* Composer */}
      <footer className="shrink-0 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <form onSubmit={(e) => void handleSubmit(e)} className="mx-auto w-full max-w-3xl">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <span
                  key={att.attachmentId}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-xs"
                >
                  {att.name}
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((item) => item.attachmentId !== att.attachmentId),
                      )
                    }
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl border border-border bg-card p-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void handleFileChange(e.target.files)}
            />
            <Button
              variant="ghost"
              size="icon"
              disabled={uploading}
              title="上传附件"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="h-4 w-4" />
            </Button>

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={isRunning ? "输入以中途纠偏 (steer)..." : "给 Coco 发消息..."}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-1.5 text-base sm:text-sm outline-none placeholder:text-muted-foreground"
            />

            {isRunning && (
              <Button variant="outline" size="icon" title="停止" onClick={() => void onStop()}>
                <Square className="h-3.5 w-3.5 fill-current" />
              </Button>
            )}
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim() || sending}
              title={isRunning ? "中途纠偏" : "发送"}
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </form>
      </footer>

      <ProvidersModal
        open={providersOpen}
        onClose={() => setProvidersOpen(false)}
        onChanged={onRefresh}
      />
    </div>
  );
}
