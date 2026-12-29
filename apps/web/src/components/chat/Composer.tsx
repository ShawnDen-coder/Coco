import { ArrowUp, LayoutTemplate, Paperclip, Square, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import type { ActiveModel, AttachmentRef, ModelInfo, QueuedMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { QueueBar } from "./QueueBar";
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
  uploading,
  sending,
  isRunning,
  sendMode,
  onChangeSendMode,
  queuedMessages,
  onDispatchQueued,
  onWithdrawQueued,
  configuredModels,
  activeModel,
  onSelectModel,
  onOpenProviders,
  onUploadFiles,
  onStop,
  onSubmit,
  textareaRef,
  fileInputRef,
}: {
  fullWidth: boolean;
  input: string;
  onChangeInput: (next: string) => void;
  attachments: AttachmentRef[];
  onRemoveAttachment: (attachmentId: string) => void;
  uploading: boolean;
  sending: boolean;
  isRunning: boolean;
  sendMode: SendMode;
  onChangeSendMode: (mode: SendMode) => void;
  queuedMessages: QueuedMessage[];
  onDispatchQueued: (itemId: string, mode: "auto" | "interrupt") => Promise<boolean>;
  onWithdrawQueued: (item: QueuedMessage) => Promise<void>;
  configuredModels: ModelInfo[];
  activeModel: ActiveModel | null;
  onSelectModel: (provider: typeof DEFAULT_PROVIDER_ID, modelId: string) => Promise<void>;
  onOpenProviders: () => void;
  onUploadFiles: (files: File[]) => Promise<void>;
  onStop: () => Promise<void>;
  onSubmit: (e?: FormEvent) => Promise<void>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
}) {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const templateMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  });

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void onSubmit();
    }
  };

  const activeModelValue = activeModel ? `${activeModel.provider}::${activeModel.modelId}` : "";

  return (
    <footer className="coco-composer-fade pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pt-8 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6">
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
          onDispatch={onDispatchQueued}
          onWithdraw={onWithdrawQueued}
        />

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.attachmentId}
                className="coco-surface-card inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px]"
              >
                {att.name}
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.attachmentId)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="coco-glass-composer rounded-2xl transition-all focus-within:ring-2 focus-within:ring-ring">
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
            className="max-h-44 min-h-[44px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground sm:text-[14px]"
          />

          <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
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
                title="上传附件"
                aria-label="上传附件"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 md:h-8 md:w-8 cursor-pointer"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <div ref={templateMenuRef} className="relative">
                <button
                  type="button"
                  title="快捷模板"
                  aria-label="快捷模板"
                  onClick={() => setTemplatesOpen((v) => !v)}
                  className={cn(
                    "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors md:h-8 md:w-8 cursor-pointer",
                    templatesOpen
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <LayoutTemplate className="h-4 w-4" />
                </button>
                {templatesOpen && (
                  <div className="coco-glass-popover absolute bottom-10 left-0 z-40 w-44 overflow-hidden rounded-xl p-1 text-xs">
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

              {configuredModels.length === 0 ? (
                <button
                  type="button"
                  onClick={onOpenProviders}
                  className="ml-1 inline-flex h-7 items-center rounded-full bg-amber-500/14 px-2.5 text-[11px] font-medium text-amber-600 transition-colors hover:bg-amber-500/20 dark:text-amber-300 cursor-pointer"
                >
                  配置 Key
                </button>
              ) : (
                <select
                  value={activeModelValue}
                  onChange={(e) => {
                    const [provider, modelId] = e.target.value.split("::");
                    if (provider === DEFAULT_PROVIDER_ID && modelId) {
                      void onSelectModel(provider, modelId);
                    }
                  }}
                  aria-label="选择模型"
                  className="ml-0.5 h-7 max-w-40 truncate rounded-full bg-muted/70 px-2.5 text-[11px] font-medium text-foreground/85 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:max-w-52 cursor-pointer"
                >
                  {!activeModelValue && <option value="">选择模型</option>}
                  {configuredModels.map((m) => (
                    <option
                      key={`${m.provider}::${m.modelId}`}
                      value={`${m.provider}::${m.modelId}`}
                    >
                      {m.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isRunning && (
                <div className="hidden items-center rounded-full border border-border bg-muted/60 p-0.5 text-[11px] sm:inline-flex">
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
                        "rounded-full px-2 py-0.5 transition-colors cursor-pointer",
                        sendMode === mode
                          ? "coco-glass-active-pill text-foreground font-medium"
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
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              )}

              <button
                type="submit"
                disabled={!input.trim() || sending}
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
                  "inline-flex h-10 w-10 items-center justify-center rounded-full transition-all duration-150 active:scale-[0.95] md:h-8 md:w-8 cursor-pointer",
                  input.trim() && !sending
                    ? "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-90"
                    : "bg-muted text-muted-foreground/60 cursor-not-allowed",
                )}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </form>
    </footer>
  );
}
