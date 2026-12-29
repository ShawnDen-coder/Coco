import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  LayoutTemplate,
  PanelLeftOpen,
  PanelRightOpen,
  Paperclip,
  Play,
  RotateCcw,
  Square,
  SquarePen,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DatasetsPanel, SchedulesPanel } from "@/components/FoundationPanels";
import { ExtensionsPanel, GovernancePanel } from "@/components/GovernancePanels";
import { InspectorPanel } from "@/components/InspectorPanel";
import { Badge } from "@/components/ui/badge";
import type { CocoState } from "@/hooks/useCoco";
import { createActionDispatcher } from "@/lib/actions";
import { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import {
  type AttachmentRef,
  orpc,
  type QueuedMessage,
  type ToolCallView,
  type UiActionPayload,
} from "@/lib/orpc";
import { type AppPreferences, loadAppPreferences, saveAppPreferences } from "@/lib/preferences";
import { applyThemePreference, readThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { MessageSegmentsView } from "@/renderers/BlockRegistry";
import { splitMessageSegments } from "@/renderers/splitter";
import { ApprovalCard, ToolCard } from "@/renderers/ToolCardRegistry";
import { SettingsDialog, type SettingsTabId } from "@/settings/SettingsDialog";
import { loadSidebarPreferences, saveSidebarPreferences } from "@/sidebar/registry";
import { Sidebar } from "@/sidebar/Sidebar";
import type { SidebarPreferences, WorkspaceView } from "@/sidebar/types";

const PROMPT_TEMPLATES = [
  { label: "总结要点", prompt: "请用简洁的要点总结以下内容，并标注关键结论：" },
  { label: "拆解计划", prompt: "帮我把下面的目标拆解成可执行的步骤和里程碑：" },
  { label: "代码审查", prompt: "请审查这段改动，重点关注潜在 bug、边界条件和可维护性：" },
  { label: "检查进展", prompt: "检查当前工作区并总结已完成内容与下一步建议。" },
];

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

export function ChatView({
  state,
  onSend,
  onWithdrawQueued,
  onDispatchQueued,
  onStop,
  onSelectModel,
  onResolveApproval,
  onSubmitUiAction,
  onUploadFile,
  onRefresh,
  onLogout,
  onCreateSession,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onPinSession,
  onDeleteSession,
}: {
  state: CocoState;
  onSend: (
    text: string,
    options?: {
      mode?: "auto" | "steer" | "follow_up" | "interrupt";
      attachments?: AttachmentRef[];
    },
  ) => Promise<boolean>;
  onWithdrawQueued: (itemId: string) => Promise<QueuedMessage | undefined>;
  onDispatchQueued: (itemId: string, mode?: "auto" | "interrupt") => Promise<boolean>;
  onStop: () => Promise<void>;
  onSelectModel: (provider: typeof DEFAULT_PROVIDER_ID, modelId: string) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onSubmitUiAction: (payload: UiActionPayload) => Promise<void>;
  onUploadFile: (file: File) => Promise<AttachmentRef>;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onCreateSession: () => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
}) {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [attachmentsBySession, setAttachmentsBySession] = useState<Record<string, AttachmentRef[]>>(
    {},
  );
  const [sendModeBySession, setSendModeBySession] = useState<
    Record<string, "steer" | "follow_up" | "interrupt">
  >({});
  const [queueExpanded, setQueueExpanded] = useState(true);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("preferences");
  const [appPrefs, setAppPrefs] = useState<AppPreferences>(() => loadAppPreferences());
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPreferences>(() =>
    loadSidebarPreferences(),
  );
  const [activeView, setActiveView] = useState<WorkspaceView>("chat");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const dragCounterRef = useRef(0);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const pinnedToBottomRef = useRef(true);
  const scrollBySessionRef = useRef<Record<string, { top: number; pinned: boolean }>>({});
  const endRef = useRef<HTMLDivElement>(null);

  const input = draftsBySession[state.sessionId] ?? "";
  const setInput = (next: string) => {
    const key = state.sessionId;
    setDraftsBySession((prev) => (prev[key] === next ? prev : { ...prev, [key]: next }));
  };
  const attachments = attachmentsBySession[state.sessionId] ?? [];
  const setSessionAttachments = (
    sessionId: string,
    updater: (prev: AttachmentRef[]) => AttachmentRef[],
  ) => {
    setAttachmentsBySession((prev) => ({
      ...prev,
      [sessionId]: updater(prev[sessionId] ?? []),
    }));
  };
  const sendMode = sendModeBySession[state.sessionId] ?? appPrefs.defaultSendMode;
  const setSendMode = (mode: "steer" | "follow_up" | "interrupt") => {
    const key = state.sessionId;
    setSendModeBySession((prev) => ({ ...prev, [key]: mode }));
  };

  const isRunning = state.status === "running" || state.status === "waiting_approval";

  const backgroundActivity = useMemo(() => {
    let waiting = false;
    let running = false;
    let unread = false;
    for (const s of state.sessions) {
      if (s.sessionId === state.sessionId) continue;
      if (s.status === "waiting_approval") waiting = true;
      else if (s.status === "running") running = true;
      else if (s.unread && !s.archived) unread = true;
    }
    return { waiting, running, unread };
  }, [state.sessions, state.sessionId]);

  const handleChangeSidebarPrefs = (next: SidebarPreferences) => {
    setSidebarPrefs(next);
    saveSidebarPreferences(next);
  };

  const handleChangeAppPrefs = (next: AppPreferences) => {
    setAppPrefs(next);
    saveAppPreferences(next);
  };

  const openSettings = (tab: SettingsTabId = "preferences") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const handleChangeTheme = (next: ThemePreference) => {
    setTheme(next);
    applyThemePreference(next);
  };

  // Apply font-size preference to document root.
  useEffect(() => {
    document.documentElement.dataset.fontSize = appPrefs.fontSize;
  }, [appPrefs.fontSize]);

  // Close template popover on outside click.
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

  // Follow system theme changes when preference is "system".
  useEffect(() => {
    if (theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyThemePreference("system");
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [theme]);

  // Global keyboard shortcuts: Cmd/Ctrl+B toggles sidebar, Cmd/Ctrl+K opens search.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setMobileSidebarOpen((v) => !v);
        } else {
          setSidebarPrefs((prev) => {
            const next = { ...prev, collapsed: !prev.collapsed };
            saveSidebarPreferences(next);
            return next;
          });
        }
      } else if (key === "k") {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setMobileSidebarOpen(true);
        } else {
          setSidebarPrefs((prev) => {
            if (!prev.collapsed) return prev;
            const next = { ...prev, collapsed: false };
            saveSidebarPreferences(next);
            return next;
          });
        }
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Auto-resize composer textarea cleanly.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  });

  useEffect(() => {
    if (editingTitle) {
      setTitleDraft(state.sessionTitle);
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle, state.sessionTitle]);

  const dispatchAction = useMemo(
    () =>
      createActionDispatcher({
        onPrefillInput: (text) => {
          setDraftsBySession((prev) => ({ ...prev, [state.sessionId]: text }));
          textareaRef.current?.focus();
        },
        onAgentAction: async (action) => {
          await onSubmitUiAction({
            id: action.id,
            actionType: action.actionType,
            label: action.label,
            params: action.params,
            formState: action.formState,
          });
        },
        rpcHandlers: {
          "scheduler.triggerManual": async (params) => {
            if (typeof params?.jobId === "string") {
              await orpc.scheduler.triggerManual({ jobId: params.jobId });
            }
          },
          "finding.transitionStatus": async (params) => {
            if (
              typeof params?.findingId === "string" &&
              (params.status === "open" ||
                params.status === "ack" ||
                params.status === "resolved" ||
                params.status === "ignored")
            ) {
              await orpc.finding.transitionStatus({
                findingId: params.findingId,
                status: params.status,
              });
            }
          },
          "approval.resolve": async (params) => {
            if (
              typeof params?.approvalId === "string" &&
              typeof params?.targetScope === "string" &&
              (params.decision === "approve" || params.decision === "deny")
            ) {
              await orpc.approval.resolve({
                approvalId: params.approvalId,
                targetScope: params.targetScope,
                decision: params.decision,
                expectedCanonicalArgsHash:
                  typeof params.expectedCanonicalArgsHash === "string"
                    ? params.expectedCanonicalArgsHash
                    : undefined,
              });
            }
          },
          "changeset.settleUnknown": async (params) => {
            if (
              typeof params?.changesetId === "string" &&
              typeof params?.stepId === "string" &&
              (params.resolution === "confirmed" || params.resolution === "rejected")
            ) {
              await orpc.changeset.settleUnknown({
                changesetId: params.changesetId,
                stepId: params.stepId,
                resolution: params.resolution,
              });
            }
          },
          "action.runUi": async (params) => {
            if (
              typeof params?.actionId === "string" &&
              typeof params?.actionType === "string" &&
              state.sessionId
            ) {
              await orpc.action.runUi({
                sessionId: state.sessionId,
                actionId: params.actionId,
                actionType: params.actionType,
                params:
                  params.params && typeof params.params === "object"
                    ? (params.params as Record<string, unknown>)
                    : undefined,
              });
            }
          },
        },
      }),
    [onSubmitUiAction, state.sessionId],
  );

  // Preserve per-session scroll position when switching sessions.
  const prevSessionIdRef = useRef(state.sessionId);
  useEffect(() => {
    if (prevSessionIdRef.current !== state.sessionId) {
      const prevId = prevSessionIdRef.current;
      const el = scrollContainerRef.current;
      if (prevId && el) {
        scrollBySessionRef.current[prevId] = {
          top: el.scrollTop,
          pinned: pinnedToBottomRef.current,
        };
      }
      prevSessionIdRef.current = state.sessionId;
      setEditingTitle(false);

      const saved = scrollBySessionRef.current[state.sessionId];
      if (saved && !saved.pinned && el) {
        pinnedToBottomRef.current = false;
        setShowScrollToLatest(true);
        requestAnimationFrame(() => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = saved.top;
          }
        });
      } else {
        pinnedToBottomRef.current = true;
        setShowScrollToLatest(false);
        endRef.current?.scrollIntoView({ behavior: "auto" });
      }
    }
  }, [state.sessionId]);

  const scrollKey = `${state.sessionId}:${state.messages.length}:${state.activeTurnText.length}:${state.pendingApprovals.length}`;
  useEffect(() => {
    if (scrollKey && pinnedToBottomRef.current) {
      endRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [scrollKey]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    pinnedToBottomRef.current = pinned;
    setShowScrollToLatest(!pinned);
    if (state.sessionId) {
      scrollBySessionRef.current[state.sessionId] = { top: el.scrollTop, pinned };
    }
  };

  const scrollToLatest = () => {
    pinnedToBottomRef.current = true;
    setShowScrollToLatest(false);
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    const targetSessionId = state.sessionId;
    const submittedText = input;
    const submittedAttachments = attachments;
    const submittedIds = new Set(submittedAttachments.map((a) => a.attachmentId));
    setSending(true);
    try {
      const ok = await onSend(trimmed, {
        mode: isRunning ? sendMode : "auto",
        attachments: submittedAttachments.length > 0 ? submittedAttachments : undefined,
      });
      if (!ok) return;
      // Only consume the draft and attachments that were actually submitted;
      // preserve any newer edits or failed sends.
      setDraftsBySession((prev) =>
        prev[targetSessionId] === submittedText ? { ...prev, [targetSessionId]: "" } : prev,
      );
      if (submittedIds.size > 0) {
        setSessionAttachments(targetSessionId, (prev) =>
          prev.filter((a) => !submittedIds.has(a.attachmentId)),
        );
      }
      if (!isRunning) {
        pinnedToBottomRef.current = true;
        setShowScrollToLatest(false);
      }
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

  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const targetSessionId = state.sessionId;
    setUploadError(null);
    setUploading(true);
    try {
      const uploaded: AttachmentRef[] = [];
      for (const file of files) {
        uploaded.push(await onUploadFile(file));
      }
      setSessionAttachments(targetSessionId, (prev) => [...prev, ...uploaded]);
    } catch (err) {
      setUploadError(getErrorMessage(err, "上传失败"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleWithdrawToDraft = async (item: QueuedMessage) => {
    const targetSessionId = state.sessionId;
    const withdrawn = await onWithdrawQueued(item.id);
    if (!withdrawn) return;
    setDraftsBySession((prev) => {
      const existing = prev[targetSessionId] ?? "";
      return {
        ...prev,
        [targetSessionId]: existing.trim() ? `${withdrawn.text}\n${existing}` : withdrawn.text,
      };
    });
    textareaRef.current?.focus();
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragActive(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files.length > 0) {
      void uploadFiles(Array.from(e.dataTransfer.files));
    }
  };

  const commitTitleRename = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === state.sessionTitle || !state.sessionId) return;
    await onRenameSession(state.sessionId, trimmed);
  };

  const activeModelValue = state.activeModel
    ? `${state.activeModel.provider}::${state.activeModel.modelId}`
    : "";

  const configuredModels = state.models.filter((m) => m.configured);

  const hasBgDot =
    backgroundActivity.waiting || backgroundActivity.running || backgroundActivity.unread;

  return (
    <div className="coco-ambient-canvas flex h-dvh overflow-hidden text-foreground">
      <Sidebar
        prefs={sidebarPrefs}
        onChangePrefs={handleChangeSidebarPrefs}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        sessions={state.sessions}
        activeSessionId={state.sessionId}
        activeView={activeView}
        onSelectView={setActiveView}
        searchOpen={searchOpen}
        onSetSearchOpen={setSearchOpen}
        authRequired={state.authRequired}
        hasConfiguredModel={configuredModels.length > 0}
        onOpenSettings={openSettings}
        onLogout={onLogout}
        onCreateSession={onCreateSession}
        onSelectSession={onSelectSession}
        onRenameSession={onRenameSession}
        onArchiveSession={onArchiveSession}
        onPinSession={onPinSession}
        onDeleteSession={onDeleteSession}
      />

      {/* Main rounded inset workspace sheet (matches Lody / Linear frame silhouette) */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Window-level file drop zone */}
      <div
        className={cn(
          "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background transition-[margin] duration-200 ease-out",
          "md:my-2 md:mr-2 md:rounded-2xl md:border md:border-border/80 md:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
          sidebarPrefs.collapsed && "md:ml-2",
        )}
        onDragEnter={handleDragEnter}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Whisper-quiet feathered top titlebar (soft gradient + progressive blur, no hard cut) */}
        <header className="coco-glass-bar pointer-events-none absolute inset-x-0 top-0 z-20 flex h-16 shrink-0 items-start justify-between gap-2 px-3 pt-2 sm:px-4">
          <div
            className="coco-header-blur pointer-events-none absolute inset-0 -z-10"
            aria-hidden="true"
          />
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5 h-8">
            {/* Mobile drawer toggle (40px touch target) */}
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="打开侧边栏"
              className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
              {hasBgDot && (
                <span
                  className={cn(
                    "absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full",
                    backgroundActivity.waiting ? "bg-amber-400 animate-pulse" : "bg-indicator",
                  )}
                />
              )}
            </button>

            {/* Desktop expand toggle (visible when sidebar is collapsed) */}
            {sidebarPrefs.collapsed && (
              <div className="hidden items-center gap-0.5 md:flex">
                <button
                  type="button"
                  onClick={() => handleChangeSidebarPrefs({ ...sidebarPrefs, collapsed: false })}
                  title="展开侧边栏 (⌘B)"
                  aria-label="展开侧边栏"
                  className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                  {hasBgDot && (
                    <span
                      className={cn(
                        "absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full",
                        backgroundActivity.waiting ? "bg-amber-400 animate-pulse" : "bg-indicator",
                      )}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void onCreateSession()}
                  title="新对话"
                  aria-label="新对话"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <SquarePen className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Inline-editable session title */}
            {editingTitle ? (
              <form onSubmit={(e) => void commitTitleRename(e)} className="min-w-0 flex-1">
                <input
                  ref={titleInputRef}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void commitTitleRename()}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="h-7 w-56 max-w-full rounded-lg border border-border bg-muted/60 px-2.5 text-[13px] font-medium outline-none focus:ring-2 focus:ring-ring"
                />
              </form>
            ) : (
              <button
                type="button"
                onDoubleClick={() => setEditingTitle(true)}
                title="双击重命名对话"
                className="min-w-0 truncate rounded-md px-1.5 py-0.5 text-[13px] font-medium text-foreground/90 transition-colors hover:bg-muted/60 cursor-text"
              >
                {state.sessionTitle || "新对话"}
              </button>
            )}

            {state.status === "waiting_approval" && <Badge tone="warning">待审批</Badge>}
            {state.status === "running" && <Badge tone="info">运行中</Badge>}
            {!state.connected && <Badge tone="warning">重连中...</Badge>}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-1 h-8">
            {!inspectorOpen && (
              <button
                type="button"
                onClick={() => setInspectorOpen(true)}
                title="会话详情"
                aria-label="打开会话详情面板"
                className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:inline-flex cursor-pointer"
              >
                <PanelRightOpen className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        {/* Error banner */}
        {(state.error || uploadError) && (
          <div className="absolute inset-x-0 top-12 z-20 mx-4 rounded-xl border border-red-500/25 bg-red-500/12 px-4 py-2 text-xs text-red-600 dark:text-red-300 backdrop-blur-md">
            {state.error || uploadError}
          </div>
        )}

        {activeView === "datasets" ? (
          <DatasetsPanel />
        ) : activeView === "schedules" ? (
          <SchedulesPanel />
        ) : activeView === "governance" ? (
          <GovernancePanel />
        ) : activeView === "extensions" ? (
          <ExtensionsPanel />
        ) : (
          <>
            {/* Messages stream (glides smoothly behind soft feathered header & composer) */}
            <main
              ref={scrollContainerRef}
              onScroll={handleScroll}
              className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-36 sm:px-6"
            >
              <div
                className={cn(
                  "mx-auto flex flex-col gap-6",
                  appPrefs.fullWidth ? "coco-measure-wide" : "coco-measure",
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
                          onClick={() =>
                            void dispatchAction({
                              layer: "local",
                              type: "prefill_input",
                              text: prompt,
                            })
                          }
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
                        (appPrefs.foldCompletedTurns ? (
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
                            onAction={(action) => void dispatchAction(action)}
                          />
                        </div>
                      )}
                    </div>
                  ),
                )}

                {/* Active streaming turn (live transparency — never folded while running) */}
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
                          onAction={(action) => void dispatchAction(action)}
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

                {/* Persistent turn-failure notice (never silently replays across restarts) */}
                {state.lastTurnFailure && !isRunning && (
                  <div className="coco-surface-card flex items-center justify-between gap-3 rounded-xl border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                    <span className="min-w-0 flex-1">{state.lastTurnFailure.message}</span>
                    {state.lastTurnFailure.reason === "interrupted_by_restart" && (
                      <button
                        type="button"
                        onClick={() => void onSend("继续", { mode: "auto" })}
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

            {/* Scroll-to-latest control with active-output ring */}
            {showScrollToLatest && (
              <div className="pointer-events-none absolute inset-x-0 bottom-28 z-20 flex justify-center sm:bottom-24">
                <button
                  type="button"
                  onClick={scrollToLatest}
                  aria-label="回到底部"
                  className={cn(
                    "pointer-events-auto coco-glass-popover inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground/85 transition-transform hover:scale-105 cursor-pointer",
                    state.status === "running" && "ring-2 ring-indicator/50 animate-pulse",
                  )}
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* PopAgent-style integrated frosted control composer */}
            <footer className="coco-composer-fade pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pt-8 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6">
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className={cn(
                  "pointer-events-auto mx-auto",
                  appPrefs.fullWidth ? "coco-measure-wide" : "coco-measure",
                )}
              >
                {/* Collapsible pending & paused queue strip (Lody Material Contract: one card, inset hairlines) */}
                {state.queuedMessages.length > 0 && (
                  <div className="coco-surface-card mb-2 overflow-hidden rounded-2xl text-[12px]">
                    <button
                      type="button"
                      onClick={() => setQueueExpanded((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
                        {queueExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        队列 {state.queuedMessages.length}
                        {state.queuedMessages.some((m) => m.paused) && (
                          <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                            已暂停 {state.queuedMessages.filter((m) => m.paused).length}
                          </span>
                        )}
                      </span>
                    </button>
                    {queueExpanded && (
                      <div className="border-t border-border/60">
                        {state.queuedMessages.map((item, idx) => (
                          <div key={item.id}>
                            {idx > 0 && <div className="mx-3 border-t border-border/50" />}
                            <div className="flex items-center gap-2 px-3 py-2">
                              <span
                                className={cn(
                                  "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                                  item.paused
                                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                    : item.mode === "steer"
                                      ? "bg-muted text-foreground"
                                      : "bg-muted/70 text-muted-foreground",
                                )}
                              >
                                {item.paused ? "已暂停" : item.mode === "steer" ? "纠偏" : "排队"}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-foreground/90">
                                {item.text}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                {(item.paused || !isRunning) && (
                                  <button
                                    type="button"
                                    title="发送"
                                    aria-label="发送排队消息"
                                    onClick={() =>
                                      void onDispatchQueued(
                                        item.id,
                                        isRunning ? "interrupt" : "auto",
                                      )
                                    }
                                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                                  >
                                    <Play className="h-3 w-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title="撤回至输入框"
                                  aria-label="撤回至输入框"
                                  onClick={() => void handleWithdrawToDraft(item)}
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                                >
                                  <Undo2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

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
                          onClick={() =>
                            setSessionAttachments(state.sessionId, (prev) =>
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

                <div className="coco-glass-composer rounded-2xl transition-all focus-within:ring-2 focus-within:ring-ring">
                  <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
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

                  {/* Bottom utility bar inside the composer */}
                  <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files) void uploadFiles(Array.from(e.target.files));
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

                      {/* Quick prompt templates menu */}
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
                                  setInput(input.trim() ? `${input}\n${tpl.prompt}` : tpl.prompt);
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

                      {/* Compact model selector moved into the composer bar */}
                      {configuredModels.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => openSettings("providers")}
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
                      {/* Steer vs Follow-up vs Interrupt segmented toggle while running */}
                      {isRunning && (
                        <div className="hidden items-center rounded-full border border-border bg-muted/60 p-0.5 text-[11px] sm:inline-flex">
                          <button
                            type="button"
                            onClick={() => setSendMode("steer")}
                            className={cn(
                              "rounded-full px-2 py-0.5 transition-colors cursor-pointer",
                              sendMode === "steer"
                                ? "coco-glass-active-pill text-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            纠偏
                          </button>
                          <button
                            type="button"
                            onClick={() => setSendMode("follow_up")}
                            className={cn(
                              "rounded-full px-2 py-0.5 transition-colors cursor-pointer",
                              sendMode === "follow_up"
                                ? "coco-glass-active-pill text-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            排队
                          </button>
                          <button
                            type="button"
                            onClick={() => setSendMode("interrupt")}
                            className={cn(
                              "rounded-full px-2 py-0.5 transition-colors cursor-pointer",
                              sendMode === "interrupt"
                                ? "coco-glass-active-pill text-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            打断
                          </button>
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
          </>
        )}

        {/* Full-window frosted drag-and-drop overlay */}
        {dragActive && (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-background/45 backdrop-blur-md">
            <div className="coco-glass-sheet flex flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-indicator/60 px-10 py-8 text-center">
              <Upload className="h-7 w-7 text-indicator" />
              <div className="text-sm font-medium text-foreground">释放文件以添加到对话</div>
              <div className="text-xs text-muted-foreground">支持上传多个文件到当前会话</div>
            </div>
          </div>
        )}
      </div>

      {/* Optional collapsible right inspector panel */}
      <InspectorPanel
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        state={state}
        onPinSession={onPinSession}
        onArchiveSession={onArchiveSession}
      />

      <SettingsDialog
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onChangeTheme={handleChangeTheme}
        appPrefs={appPrefs}
        onChangeAppPrefs={handleChangeAppPrefs}
        sidebarPrefs={sidebarPrefs}
        onChangeSidebarPrefs={handleChangeSidebarPrefs}
        onProvidersChanged={onRefresh}
      />
    </div>
  );
}
