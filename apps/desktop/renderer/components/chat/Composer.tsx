import { ArrowUp, LayoutTemplate, Loader2, Paperclip, Quote, Square, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  ActiveModel,
  AttachmentRef,
  MessageQuote,
  ModelInfo,
  QueuedMessage,
  SelectModelInput,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { ContextUsage } from "./ContextUsage";
import { findCurrentModel } from "./ModelBrowser";
import { ModelPicker } from "./ModelPicker";
import { QueueBar } from "./QueueBar";
import { SessionMcpPicker } from "./SessionMcpPicker";
import type { SendMode } from "./useChatDrafts";

const PROMPT_TEMPLATES = [
  { label: "总结要点", prompt: "请用简洁的要点总结以下内容，并标注关键结论：" },
  { label: "拆解计划", prompt: "帮我把下面的目标拆解成可执行的步骤和里程碑：" },
  { label: "代码审查", prompt: "请审查这段改动，重点关注潜在 bug、边界条件和可维护性：" },
  { label: "检查进展", prompt: "检查当前工作区并总结已完成内容与下一步建议。" },
];

export function Composer({
  fullWidth,
  input,
  onChangeInput,
  attachments,
  onRemoveAttachment,
  quotes = [],
  onRemoveQuote,
  editingQueuedIndex,
  onCancelEditQueued,
  uploading,
  sending,
  isRunning,
  sendMode,
  onChangeSendMode,
  queuedMessages,
  editingQueuedId,
  onDispatchQueued,
  onWithdrawQueued,
  onReorderQueued,
  onStartEditQueued,
  onRemoveQueued,
  configuredModels,
  sessionId,
  onManageProviders,
  activeModel,
  onSelectModel,
  enabledMcpServers,
  onChangeEnabledMcpServers,
  onUploadFiles,
  onStop,
  onSubmit,
  onHeightChange,
  textareaRef,
  fileInputRef,
}: {
  fullWidth: boolean;
  input: string;
  onChangeInput: (next: string) => void;
  attachments: AttachmentRef[];
  onRemoveAttachment: (attachmentId: string) => void;
  quotes?: MessageQuote[];
  onRemoveQuote?: (quoteId: string) => void;
  editingQueuedIndex?: number | null;
  onCancelEditQueued?: () => void;
  uploading: boolean;
  sending: boolean;
  isRunning: boolean;
  sendMode: SendMode;
  onChangeSendMode: (mode: SendMode) => void;
  queuedMessages: QueuedMessage[];
  editingQueuedId?: string | null;
  onDispatchQueued: (itemId: string, mode: "auto" | "interrupt") => Promise<boolean>;
  onWithdrawQueued: (item: QueuedMessage) => Promise<void>;
  onReorderQueued?: (itemId: string, targetIndex: number) => Promise<boolean>;
  onStartEditQueued?: (item: QueuedMessage) => void;
  onRemoveQueued?: (itemId: string) => Promise<boolean>;
  configuredModels: ModelInfo[];
  activeModel: ActiveModel | null;
  onSelectModel: (selection: SelectModelInput) => Promise<void>;
  enabledMcpServers?: string[];
  onChangeEnabledMcpServers?: (next: string[] | undefined) => void;
  sessionId: string;
  onManageProviders: () => void;
  onUploadFiles: (files: File[]) => Promise<void>;
  onStop: () => Promise<void>;
  onSubmit: (e?: FormEvent) => Promise<void>;
  onHeightChange?: (height: number) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
}) {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = footerRef.current;
    if (!el || !onHeightChange || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h) onHeightChange(Math.ceil(h));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onHeightChange]);

  useEffect(() => {
    if (!templatesOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setTemplatesOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [templatesOpen]);

  const current = findCurrentModel(configuredModels, activeModel);
  const canSend = !!input.trim() && !sending && !!current && !current.unavailableReason;
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && editingQueuedId && onCancelEditQueued) {
      e.preventDefault();
      onCancelEditQueued();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) void onSubmit();
    }
  };

  return (
    <footer
      ref={footerRef}
      className="coco-composer-fade pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pt-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8"
    >
      <form
        onSubmit={(e) => void onSubmit(e)}
        className={cn(
          "pointer-events-auto mx-auto",
          fullWidth ? "coco-measure-wide" : "coco-measure",
        )}
      >
        <QueueBar
          items={queuedMessages}
          isRunning={isRunning}
          editingItemId={editingQueuedId}
          onDispatch={onDispatchQueued}
          onWithdraw={onWithdrawQueued}
          onReorder={onReorderQueued}
          onStartEdit={onStartEditQueued}
          onRemove={onRemoveQueued}
        />

        {editingQueuedIndex != null && onCancelEditQueued && (
          <div className="coco-surface-card mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-caption">
            <span className="text-foreground/90">
              正在编辑第 {editingQueuedIndex} 条排队消息 · 按 Esc 取消
            </span>
            <button
              type="button"
              onClick={onCancelEditQueued}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              取消编辑
            </button>
          </div>
        )}

        {quotes.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {quotes.map((quote) => (
              <span
                key={quote.id}
                className="coco-surface-card inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-caption"
                title={quote.text}
              >
                <Quote className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="max-w-[220px] truncate text-foreground/90">
                  {quote.text.replace(/\s+/g, " ")}
                </span>
                {onRemoveQuote && (
                  <button
                    type="button"
                    aria-label="移除引用"
                    onClick={() => onRemoveQuote(quote.id)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.attachmentId}
                className="coco-surface-card inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-footnote"
              >
                {att.name}
                <button
                  type="button"
                  aria-label={`移除附件 ${att.name}`}
                  onClick={() => onRemoveAttachment(att.attachmentId)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="coco-glass-composer rounded-xl transition-all focus-within:ring-2 focus-within:ring-ring">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => onChangeInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder={
              isRunning
                ? sendMode === "steer"
                  ? "输入以中途纠偏 (steer)..."
                  : sendMode === "interrupt"
                    ? "输入以打断当前轮并保留队列..."
                    : "输入以加入下一轮排队 (follow up)..."
                : "给 Coco 发消息，或拖入文件..."
            }
            className="field-sizing-content max-h-40 min-h-[38px] w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-subheadline leading-composer outline-none placeholder:text-muted-foreground"
          />

          <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
            <div className="flex min-w-0 items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void onUploadFiles(Array.from(e.target.files));
                }}
              />
              <button
                type="button"
                disabled={uploading}
                title={uploading ? "正在上传附件..." : "上传附件"}
                aria-label={uploading ? "正在上传附件" : "上传附件"}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 md:h-7 md:w-7 cursor-pointer"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Paperclip className="h-3.5 w-3.5" />
                )}
              </button>

              <div ref={templateMenuRef} className="relative">
                <button
                  type="button"
                  title="快捷模板"
                  aria-label="快捷模板"
                  onClick={() => setTemplatesOpen((v) => !v)}
                  className={cn(
                    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors md:h-7 md:w-7 cursor-pointer",
                    templatesOpen
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <LayoutTemplate className="h-3.5 w-3.5" />
                </button>
                {templatesOpen && (
                  <div className="coco-glass-popover absolute bottom-10 left-0 z-40 w-44 overflow-hidden rounded-xl p-1 text-footnote">
                    {PROMPT_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => {
                          onChangeInput(input.trim() ? `${input}\n${tpl.prompt}` : tpl.prompt);
                          setTemplatesOpen(false);
                          textareaRef.current?.focus();
                        }}
                        className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <ModelPicker
                key={sessionId}
                sessionId={sessionId}
                models={configuredModels}
                active={activeModel}
                onSelect={onSelectModel}
                onManage={onManageProviders}
                disabled={isRunning || sending || queuedMessages.length > 0}
              />

              {onChangeEnabledMcpServers && (
                <SessionMcpPicker
                  value={enabledMcpServers}
                  onChange={onChangeEnabledMcpServers}
                  disabled={sending || isRunning || queuedMessages.length > 0}
                />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {current && sessionId && (
                <ContextUsage
                  key={JSON.stringify([sessionId, current.connectionId, current.modelId])}
                  sessionId={sessionId}
                  running={isRunning}
                />
              )}
              {isRunning && (
                <div className="inline-flex items-center rounded-full border border-border bg-muted/60 p-0.5 text-caption">
                  {(
                    [
                      ["steer", "纠偏"],
                      ["follow_up", "排队"],
                      ["interrupt", "打断"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeSendMode(mode)}
                      className={cn(
                        "rounded-full px-1.5 py-0.5 transition-colors sm:px-2 cursor-pointer",
                        sendMode === mode
                          ? "coco-glass-active-pill text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {isRunning && (
                <button
                  type="button"
                  onClick={() => void onStop()}
                  title="停止并保留队列"
                  aria-label="停止生成"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                </button>
              )}

              <button
                type="submit"
                disabled={!canSend}
                title={
                  isRunning
                    ? sendMode === "steer"
                      ? "中途纠偏"
                      : sendMode === "interrupt"
                        ? "打断并发送"
                        : "加入队列"
                    : "发送"
                }
                aria-label="发送消息"
                className={cn(
                  "inline-flex h-9 w-9 items-center justify-center rounded-full transition-all duration-150 active:scale-[0.95] md:h-7 md:w-7 cursor-pointer",
                  canSend
                    ? "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-90"
                    : "bg-muted text-muted-foreground/60 cursor-not-allowed",
                )}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </form>
    </footer>
  );
}
