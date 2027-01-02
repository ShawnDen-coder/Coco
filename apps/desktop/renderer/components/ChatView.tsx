import { buildAppLink } from "@coco/app-protocol";
import { AlertCircle, ArrowDown, Upload, X } from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CommandSearchDialog } from "@/components/CommandSearchDialog";
import { ChatHeader } from "@/components/chat/ChatHeader";
import { Composer } from "@/components/chat/Composer";
import { MessageRail } from "@/components/chat/MessageRail";
import { MessageTranscript } from "@/components/chat/MessageTranscript";
import { PinnedMessageBanner } from "@/components/chat/PinnedMessageBanner";
import { SelectionQuoteTooltip } from "@/components/chat/SelectionQuoteTooltip";
import { useChatDrafts } from "@/components/chat/useChatDrafts";
import { InspectorPanel } from "@/components/InspectorPanel";
import { ChatViewLayout, type OpenPluginView } from "@/components/PluginViewHost";
import { ViewPaneSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import type { CocoState } from "@/hooks/useCoco";
import { createActionDispatcher } from "@/lib/actions";
import {
  getAppViewsVersion,
  isCurrentView,
  type ResolvedAppView,
  subscribeAppViews,
} from "@/lib/app-views";
import { getErrorMessage } from "@/lib/errors";
import {
  type ApprovalRecord,
  type AttachmentRef,
  type ChatMessage,
  type ForkSessionResult,
  type MessageQuote,
  orpc,
  type QueuedMessage,
  type SelectModelInput,
  type UiActionPayload,
  type UpdateQueuedResult,
  type WorkspaceFolderDto,
} from "@/lib/orpc";
import type { AppPreferences } from "@/lib/preferences";
import { createRpcActionHandlers } from "@/lib/rpc-action-handlers";
import { readSessionMcpSelection, writeSessionMcpSelection } from "@/lib/session-mcp";
import { applyThemePreference, readThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  getAllInspectorTabs,
  getInspectorTabRegistryVersion,
  subscribeInspectorTabRegistry,
} from "@/plugins/inspector-registry";
import type { ViewEntry } from "@/renderers/block-types";
import type { SettingsDestination } from "@/settings/destination";
import {
  getSidebarNavItem,
  getSidebarRegistryVersion,
  loadSidebarPreferences,
  saveSidebarPreferences,
  subscribeSidebarRegistry,
} from "@/sidebar/registry";
import { Sidebar } from "@/sidebar/Sidebar";
import type { SidebarPreferences, WorkspaceView } from "@/sidebar/types";

const SettingsDialog = lazy(() =>
  import("@/settings/SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
);

const ScheduleDialog = lazy(() =>
  import("@/components/panels/schedules/ScheduleDialog").then((m) => ({
    default: m.ScheduleDialog,
  })),
);

const DevGenUIDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@/devtools/CocoGenUIDevtools").then((m) => ({ default: m.CocoGenUIDevtools })),
    )
  : null;

function ViewFallback() {
  return <ViewPaneSkeleton />;
}

function useAppViewNavigation(
  state: CocoState,
  activeView: WorkspaceView,
  onSelectView: (view: WorkspaceView) => void,
) {
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDestination, setSettingsDestination] =
    useState<SettingsDestination>("preferences");
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const openSettings = useCallback((destination: SettingsDestination = "preferences") => {
    setSettingsDestination(destination);
    setSettingsOpen(true);
  }, []);

  const [opened, setOpened] = useState<OpenPluginView | null>(null);
  const viewTrigger = useRef<HTMLElement | null>(null);
  useSyncExternalStore(subscribeAppViews, getAppViewsVersion);
  const pluginView =
    opened &&
    (opened.view.presentation !== "inline" ||
      (!settingsOpen &&
        (state.messages.some((m) => m.id === opened.messageId) ||
          state.activeTurnId === opened.messageId))) &&
    activeView === "chat" &&
    opened.sessionId === state.sessionId &&
    isCurrentView(opened.view)
      ? opened
      : null;
  useLayoutEffect(() => {
    if (pluginView) return;
    const trigger = viewTrigger.current;
    viewTrigger.current = null;
    if (opened) {
      // Invalidation or session change: never move focus back to the old session.
      setOpened(null);
    } else if (trigger?.isConnected && document.activeElement === document.body) {
      // The workspace hides the transcript until this commit has finished.
      trigger.focus();
    }
  }, [opened, pluginView]);
  const openView = useCallback(
    ({
      view,
      intent,
      messageId,
      entry,
    }: ResolvedAppView & { messageId?: string; entry?: ViewEntry }) => {
      if (view.kind === "builtin") {
        view.open({ openSettings, openSchedules: () => onSelectView("schedules") });
        return;
      }
      if (view.presentation !== "inline") setInspectorOpen(false);
      if (!entry?.selection)
        viewTrigger.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const uri = buildAppLink(view.route, intent.params);
      setOpened((current) =>
        current?.view === view &&
        current.sessionId === state.sessionId &&
        current.uri === uri &&
        current.messageId === messageId &&
        current.entry?.source === entry?.source &&
        !entry?.selection
          ? current
          : { view, intent, uri, messageId, entry, sessionId: state.sessionId },
      );
    },
    [openSettings, onSelectView, state.sessionId],
  );
  return {
    settingsOpen,
    settingsDestination,
    openSettings,
    closeSettings,
    pluginView,
    setOpened,
    openView,
    inspectorOpen,
    setInspectorOpen,
  };
}

function useChatScroll(state: CocoState) {
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const pinnedToBottomRef = useRef(true);
  const scrollBySessionRef = useRef<Record<string, { top: number; pinned: boolean }>>({});
  const endRef = useRef<HTMLDivElement>(null);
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

      const saved = scrollBySessionRef.current[state.sessionId];
      if (saved && !saved.pinned && el) {
        pinnedToBottomRef.current = false;
        setShowScrollToLatest(true);
        const frame = requestAnimationFrame(() => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = saved.top;
          }
        });
        return () => cancelAnimationFrame(frame);
      } else {
        pinnedToBottomRef.current = true;
        setShowScrollToLatest(false);
        endRef.current?.scrollIntoView({ behavior: "auto" });
      }
    }
  }, [state.sessionId]);

  const scrollKey = `${state.sessionId}:${state.messages.length}:${state.activeTurnText.length}:${state.pendingApprovals.length}`;
  const scrollRafRef = useRef<number | null>(null);
  useEffect(() => {
    if (!scrollKey || !pinnedToBottomRef.current) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (pinnedToBottomRef.current) {
        endRef.current?.scrollIntoView({ behavior: "auto" });
      }
    });
  }, [scrollKey]);
  useEffect(
    () => () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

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
  const pinSubmitted = (sessionId: string) => {
    if (sessionId !== prevSessionIdRef.current) return;
    pinnedToBottomRef.current = true;
    setShowScrollToLatest(false);
  };
  return {
    showScrollToLatest,
    scrollContainerRef,
    endRef,
    handleScroll,
    scrollToLatest,
    pinSubmitted,
  };
}

type ChatProps = Parameters<typeof ChatView>[0];
type DraftActions = ReturnType<typeof useChatDrafts>;
function useChatAttachments(
  sessionId: string,
  activeView: WorkspaceView,
  onUploadFile: ChatProps["onUploadFile"],
  setSessionAttachments: DraftActions["setSessionAttachments"],
) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const activeSession = useRef(sessionId);
  useLayoutEffect(() => {
    activeSession.current = sessionId;
    setUploadError(null);
  }, [sessionId]);
  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const targetSessionId = sessionId;
    setUploadError(null);
    setUploading(true);
    try {
      const uploaded: AttachmentRef[] = [];
      for (const file of files) {
        uploaded.push(await onUploadFile(file));
      }
      setSessionAttachments(targetSessionId, (prev) => [...prev, ...uploaded]);
    } catch (err) {
      if (activeSession.current === targetSessionId)
        setUploadError(getErrorMessage(err, "上传失败"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };
  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (activeView !== "chat" || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (activeView !== "chat" || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragActive(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (activeView !== "chat") return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files.length > 0) {
      void uploadFiles(Array.from(e.dataTransfer.files));
    }
  };
  function clearDrag() {
    setDragActive(false);
    dragCounterRef.current = 0;
  }
  return {
    fileInputRef,
    uploadFiles,
    uploadError,
    setUploadError,
    uploading,
    dragActive,
    clearDrag,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  };
}
function useChatSubmission(
  state: CocoState,
  onSend: ChatProps["onSend"],
  onUpdateQueued: ChatProps["onUpdateQueued"],
  drafts: DraftActions,
  enabledMcpServers: string[] | undefined,
  pinSubmitted: (sessionId: string) => void,
  onNotice: (message: string | null) => void,
) {
  const {
    input,
    attachments,
    quotes,
    editingQueuedId,
    consumeSubmitted,
    sendMode,
    setEditingQueuedId,
  } = drafts;
  const [sending, setSending] = useState(false);
  const isRunning = state.status === "running" || state.status === "waiting_approval";
  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    const targetSessionId = state.sessionId;
    if (editingQueuedId && onUpdateQueued) {
      setSending(true);
      try {
        const res = await onUpdateQueued(editingQueuedId, trimmed);
        setEditingQueuedId(targetSessionId, null);
        if (res?.ok) {
          consumeSubmitted(targetSessionId, input, new Set());
        } else if (res?.outcome === "already_started") {
          // Keep the user's edited text as a normal draft so nothing is lost.
          onNotice("这条消息已经开始执行，你的修改已保留在输入框草稿中。");
        }
      } finally {
        setSending(false);
      }
      return;
    }
    const submittedText = input;
    const submittedAttachments = attachments;
    const submittedQuotes = quotes;
    const submittedIds = new Set(submittedAttachments.map((a) => a.attachmentId));
    const submittedQuoteIds = new Set(submittedQuotes.map((q) => q.id));
    setSending(true);
    try {
      const ok = await onSend(trimmed, {
        mode: isRunning ? sendMode : "auto",
        attachments: submittedAttachments.length > 0 ? submittedAttachments : undefined,
        quotes: submittedQuotes.length > 0 ? submittedQuotes : undefined,
        enabledMcpServers,
      });
      if (!ok) return;
      consumeSubmitted(targetSessionId, submittedText, submittedIds, submittedQuoteIds);
      if (!isRunning) pinSubmitted(targetSessionId);
    } finally {
      setSending(false);
    }
  };
  return { sending, handleSubmit };
}

export function ChatView({
  appPrefs,
  onChangeAppPrefs,
  state,
  folders,
  onSend,
  onWithdrawQueued,
  onReorderQueued,
  onUpdateQueued,
  onRemoveQueued,
  onDispatchQueued,
  onStop,
  onSelectModel,
  onResolveApproval,
  onSubmitUiAction,
  onUploadFile,
  onRefresh,
  onClearError,
  onCreateSession,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onPinSession,
  onMarkAllRead,
  onCreateFolder,
  onRenameFolder,
  onToggleFolderCollapsed,
  onDeleteFolder,
  onPinMessage,
  onForkSession,
  onDeleteSession,
}: {
  appPrefs: AppPreferences;
  onChangeAppPrefs: (next: AppPreferences) => void;
  state: CocoState;
  folders?: WorkspaceFolderDto[];
  onSend: (
    text: string,
    options?: {
      mode?: "auto" | "steer" | "follow_up" | "interrupt";
      attachments?: AttachmentRef[];
      quotes?: MessageQuote[];
      enabledMcpServers?: string[];
    },
  ) => Promise<boolean>;
  onWithdrawQueued: (itemId: string) => Promise<QueuedMessage | undefined>;
  onReorderQueued?: (itemId: string, targetIndex: number) => Promise<boolean>;
  onUpdateQueued?: (itemId: string, text: string) => Promise<UpdateQueuedResult | undefined>;
  onRemoveQueued?: (itemId: string) => Promise<boolean>;
  onDispatchQueued: (itemId: string, mode?: "auto" | "interrupt") => Promise<boolean>;
  onStop: () => Promise<void>;
  onSelectModel: (selection: SelectModelInput) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  onSubmitUiAction: (payload: UiActionPayload) => Promise<void>;
  onUploadFile: (file: File) => Promise<AttachmentRef>;
  onRefresh: () => Promise<void>;
  onClearError?: () => void;
  onCreateSession: (groupId?: string) => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onMarkAllRead?: () => Promise<void>;
  onCreateFolder?: (path: string, name?: string) => Promise<WorkspaceFolderDto | undefined>;
  onRenameFolder?: (folderId: string, name: string) => Promise<void>;
  onToggleFolderCollapsed?: (folderId: string, collapsed: boolean) => Promise<void>;
  onDeleteFolder?: (folderId: string) => Promise<void>;
  onPinMessage?: (historyId: string | null) => Promise<void>;
  onForkSession?: (
    upToMessageId: string,
    mode: "branch" | "text",
    options?: { beforeMessage?: boolean; prefillUserText?: string; title?: string },
  ) => Promise<ForkSessionResult | undefined>;
  onDeleteSession: (sessionId: string) => Promise<void>;
}) {
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPreferences>(() =>
    loadSidebarPreferences(),
  );
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [activeView, setActiveView] = useState<WorkspaceView>("chat");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const {
    settingsOpen,
    settingsDestination,
    openSettings,
    closeSettings,
    pluginView,
    setOpened,
    openView,
    inspectorOpen,
    setInspectorOpen,
  } = useAppViewNavigation(state, activeView, setActiveView);
  const [dismissedScheduleDraftIds, setDismissedScheduleDraftIds] = useState<string[]>([]);
  const [pinnedScheduleDraftId, setPinnedScheduleDraftId] = useState<string | null>(null);

  const activeScheduleApproval = useMemo(() => {
    const draftApprovals = state.pendingApprovals.filter((ap) => Boolean(ap.scheduleDraft));
    if (draftApprovals.length === 0) return null;
    if (pinnedScheduleDraftId) {
      const pinned = draftApprovals.find((ap) => ap.approvalId === pinnedScheduleDraftId);
      if (pinned) return pinned;
    }
    return draftApprovals.find((ap) => !dismissedScheduleDraftIds.includes(ap.approvalId)) ?? null;
  }, [state.pendingApprovals, pinnedScheduleDraftId, dismissedScheduleDraftIds]);

  const handleDismissScheduleDraft = useCallback((approvalId: string) => {
    setPinnedScheduleDraftId((curr) => (curr === approvalId ? null : curr));
    setDismissedScheduleDraftIds((prev) =>
      prev.includes(approvalId) ? prev : [...prev, approvalId],
    );
  }, []);

  const handleOpenScheduleDraft = useCallback((approval: ApprovalRecord) => {
    setDismissedScheduleDraftIds((prev) => prev.filter((id) => id !== approval.approvalId));
    setPinnedScheduleDraftId(approval.approvalId);
  }, []);

  const handleSaveScheduleDraft = useCallback(
    async (
      approvalId: string,
      input: {
        jobId?: string;
        title: string;
        prompt: string;
        model: {
          connectionId?: string;
          provider: string;
          modelId: string;
          thinkingLevel?: string;
        } | null;
        targetMode: "new_session" | "existing_session";
        targetSessionId: string | null;
        trigger: NonNullable<ApprovalRecord["scheduleDraft"]>["trigger"];
        misfirePolicy: "skip" | "coalesce" | "catch_up";
        enabled: boolean;
      },
    ) => {
      await orpc.scheduler.upsertJob({ ...input, approvalId });
      setPinnedScheduleDraftId((curr) => (curr === approvalId ? null : curr));
    },
    [],
  );
  const {
    showScrollToLatest,
    scrollContainerRef,
    endRef,
    handleScroll,
    scrollToLatest,
    pinSubmitted,
  } = useChatScroll(state);
  const [actionError, setActionError] = useState<string | null>(null);
  const [composerHeight, setComposerHeight] = useState(116);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    [],
  );

  const [mcpSelection, setMcpSelection] = useState<{ sessionId: string; servers?: string[] }>();
  const enabledMcpServers = useMemo(
    () =>
      mcpSelection?.sessionId === state.sessionId
        ? mcpSelection.servers
        : readSessionMcpSelection(state.sessionId),
    [mcpSelection, state.sessionId],
  );
  const handleChangeEnabledMcpServers = (next: string[] | undefined) => {
    setMcpSelection({ sessionId: state.sessionId, servers: next });
    writeSessionMcpSelection(state.sessionId, next);
  };

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const drafts = useChatDrafts(state.sessionId, appPrefs.defaultSendMode);
  const {
    input,
    attachments,
    quotes,
    sendMode,
    editingQueuedId,
    setInput,
    setDraftForSession,
    setSessionAttachments,
    addQuote,
    removeQuote,
    setSendMode,
    setEditingQueuedId,
    prependDraft,
  } = drafts;
  const { sending, handleSubmit } = useChatSubmission(
    state,
    onSend,
    onUpdateQueued,
    drafts,
    enabledMcpServers,
    pinSubmitted,
    setActionError,
  );
  const {
    fileInputRef,
    uploadFiles,
    uploadError,
    setUploadError,
    uploading,
    dragActive,
    clearDrag,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  } = useChatAttachments(state.sessionId, activeView, onUploadFile, setSessionAttachments);

  const isRunning = state.status === "running" || state.status === "waiting_approval";

  const backgroundActivity = useMemo(() => {
    let failed = false;
    let waiting = false;
    let attention = false;
    let running = false;
    let unread = false;
    for (const s of state.sessions) {
      if (s.sessionId === state.sessionId) continue;
      if (s.status === "waiting_approval") waiting = true;
      else if (s.status === "running") running = true;
      else if (s.lastTurnFailure && s.lastTurnFailure.reason !== "interrupted_by_restart")
        failed = true;
      else if (s.lastTurnFailure?.reason === "interrupted_by_restart" || s.lastTurnAttention)
        attention = true;
      else if (s.unread && !s.archived) unread = true;
    }
    return { failed, waiting, attention, running, unread };
  }, [state.sessions, state.sessionId]);

  const handleChangeSidebarPrefs = (next: SidebarPreferences) => {
    setSidebarPrefs(next);
    saveSidebarPreferences(next);
  };

  const handleChangeTheme = (next: ThemePreference) => {
    setTheme(next);
    applyThemePreference(next);
  };

  // Sync portable UI preferences (`theme`, `appPrefs`, `sidebarPrefs`) with `<vault>/ui-prefs.json`.
  const vaultDirtyRef = useRef(false);
  const vaultSaveMountedRef = useRef(false);
  const latestUiPrefsRef = useRef({ theme, appPrefs, sidebarPrefs });
  latestUiPrefsRef.current = { theme, appPrefs, sidebarPrefs };
  const onChangeAppPrefsRef = useRef(onChangeAppPrefs);
  onChangeAppPrefsRef.current = onChangeAppPrefs;
  useEffect(() => {
    const getPrefs = orpc.vault?.getPrefs;
    if (!getPrefs) return;
    let cancelled = false;
    const syncedVaultKey = "coco.vault.syncedPath";
    void Promise.all([
      getPrefs(),
      window.cocoDesktop?.getVaultInfo?.().catch(() => null) ?? Promise.resolve(null),
    ])
      .then(([saved, vaultInfo]) => {
        if (cancelled) return;
        const vaultPath = vaultInfo?.currentPath ?? "";
        let prevVaultPath = "";
        try {
          prevVaultPath = window.localStorage.getItem(syncedVaultKey) ?? "";
          if (vaultPath) window.localStorage.setItem(syncedVaultKey, vaultPath);
        } catch {
          // Ignore storage errors in restricted contexts.
        }
        const switchedVault = Boolean(vaultPath && prevVaultPath !== vaultPath);
        if (!saved || !switchedVault) {
          if (vaultDirtyRef.current) return;
          const current = latestUiPrefsRef.current;
          void orpc.vault
            ?.savePrefs?.({
              version: 1,
              theme: current.theme,
              appPrefs: current.appPrefs as unknown as Record<string, unknown>,
              sidebarPrefs: current.sidebarPrefs as unknown as Record<string, unknown>,
            })
            .catch(() => {});
          return;
        }
        if (vaultDirtyRef.current) return;
        if (saved.theme === "light" || saved.theme === "dark" || saved.theme === "system") {
          setTheme(saved.theme);
          applyThemePreference(saved.theme);
        }
        if (saved.appPrefs) {
          onChangeAppPrefsRef.current({
            ...latestUiPrefsRef.current.appPrefs,
            ...(saved.appPrefs as Partial<AppPreferences>),
          });
        }
        if (saved.sidebarPrefs) {
          const merged = {
            ...latestUiPrefsRef.current.sidebarPrefs,
            ...(saved.sidebarPrefs as Partial<SidebarPreferences>),
          };
          setSidebarPrefs(merged);
          saveSidebarPreferences(merged);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!vaultSaveMountedRef.current) {
      vaultSaveMountedRef.current = true;
      return;
    }
    vaultDirtyRef.current = true;
    if (!orpc.vault?.savePrefs) return;
    void orpc.vault
      .savePrefs({
        version: 1,
        theme,
        appPrefs: appPrefs as unknown as Record<string, unknown>,
        sidebarPrefs: sidebarPrefs as unknown as Record<string, unknown>,
      })
      .catch(() => {});
  }, [theme, appPrefs, sidebarPrefs]);

  useEffect(() => {
    if (theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyThemePreference("system");
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [theme]);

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
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const uiActionStatesRef = useRef(state.uiActionStates);
  uiActionStatesRef.current = state.uiActionStates;

  const dispatchAction = useMemo(
    () =>
      createActionDispatcher({
        onOpenView: openView,
        onOpenPluginSettings: (pluginName) =>
          openSettings(pluginName ? { pluginName } : "extensions"),
        onPrefillInput: (text) => {
          setDraftForSession(state.sessionId, text);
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
        onBlockedAction: (reason) => {
          setActionError(reason);
        },
        getActionState: (actionId) => uiActionStatesRef.current[actionId],
        rpcHandlers: createRpcActionHandlers(state.sessionId),
      }),
    [onSubmitUiAction, setDraftForSession, state.sessionId, openView, openSettings],
  );

  const errorSession = useRef(state.sessionId);
  useEffect(() => {
    if (errorSession.current !== state.sessionId) {
      setActionError(null);
      errorSession.current = state.sessionId;
    }
  }, [state.sessionId]);

  const handleWithdrawToDraft = async (item: QueuedMessage) => {
    const targetSessionId = state.sessionId;
    const withdrawn = await onWithdrawQueued(item.id);
    if (!withdrawn) return;
    if (editingQueuedId === item.id) setEditingQueuedId(targetSessionId, null);
    prependDraft(targetSessionId, withdrawn.text);
    if (errorSession.current === targetSessionId) textareaRef.current?.focus();
  };

  const handleStartEditQueued = useCallback(
    (item: QueuedMessage) => {
      setEditingQueuedId(state.sessionId, item.id);
      setDraftForSession(state.sessionId, item.text);
      textareaRef.current?.focus();
    },
    [setEditingQueuedId, setDraftForSession, state.sessionId],
  );

  const handleCancelEditQueued = () => {
    setEditingQueuedId(state.sessionId, null);
    setDraftForSession(state.sessionId, "");
  };

  const editingQueuedIndex = useMemo(() => {
    if (!editingQueuedId) return null;
    const idx = state.queuedMessages.findIndex((item) => item.id === editingQueuedId);
    return idx === -1 ? null : idx + 1;
  }, [editingQueuedId, state.queuedMessages]);

  const scrollToMessage = useCallback(
    (messageId: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const el = Array.from(container.querySelectorAll<HTMLElement>("[data-ui-message-id]")).find(
        (node) => node.dataset.uiMessageId === messageId,
      );
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMessageId(messageId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(null), 1600);
    },
    [scrollContainerRef],
  );

  const handleTogglePinMessage = useCallback(
    (messageId: string, pin: boolean) => {
      if (!onPinMessage) return;
      void onPinMessage(pin ? messageId : null);
    },
    [onPinMessage],
  );

  const handleUnpinMessage = useCallback(() => {
    handleTogglePinMessage("", false);
  }, [handleTogglePinMessage]);

  const handleQuoteMessage = useCallback(
    (msg: ChatMessage) => {
      const trimmed = msg.text.trim();
      if (!trimmed) return;
      addQuote(state.sessionId, {
        id: crypto.randomUUID(),
        sourceMessageId: msg.id,
        role: msg.role,
        text: trimmed.slice(0, 50_000),
        createdAt: new Date().toISOString(),
      });
      textareaRef.current?.focus();
    },
    [addQuote, state.sessionId],
  );

  const handleFork = useCallback(
    (
      messageId: string,
      mode: "branch" | "text",
      options?: { beforeMessage?: boolean; prefillUserText?: string },
    ) => {
      if (!onForkSession) return;
      void onForkSession(messageId, mode, options).then((res) => {
        if (!res) return;
        if (res.warning) setActionError(res.warning);
        if (res.prefillText) {
          setDraftForSession(res.sessionId, res.prefillText);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }
      });
    },
    [onForkSession, setDraftForSession],
  );

  const lastUserMessage = useMemo(() => {
    for (let i = state.messages.length - 1; i >= 0; i -= 1) {
      if (state.messages[i]?.role === "user") return state.messages[i];
    }
    return undefined;
  }, [state.messages]);

  const handleRetryLastFailed = useCallback(() => {
    if (!lastUserMessage || isRunning) return;
    void onSend(lastUserMessage.text, {
      mode: "auto",
      quotes: lastUserMessage.quotes,
      enabledMcpServers,
    });
  }, [lastUserMessage, isRunning, onSend, enabledMcpServers]);

  const handleEditLastFailed = useCallback(() => {
    if (!lastUserMessage) return;
    if (editingQueuedId) {
      setActionError("请先完成或取消当前排队消息的编辑。");
      return;
    }
    setDraftForSession(state.sessionId, lastUserMessage.text);
    textareaRef.current?.focus();
  }, [lastUserMessage, editingQueuedId, setDraftForSession, state.sessionId]);

  const hasPinnedBanner = useMemo(() => {
    if (!state.pinnedHistoryId || activeView !== "chat") return false;
    return state.messages.some(
      (m) =>
        (m.id === state.pinnedHistoryId || m.leafEntryId === state.pinnedHistoryId) &&
        Boolean(m.text.trim()),
    );
  }, [state.pinnedHistoryId, state.messages, activeView]);

  const handleSafeAction = useCallback(
    (action: Parameters<typeof dispatchAction>[0]) => {
      setActionError(null);
      void dispatchAction(action).catch((err) => {
        setActionError(getErrorMessage(err, "执行操作失败"));
      });
    },
    [dispatchAction],
  );

  const sidebarVersion = useSyncExternalStore(subscribeSidebarRegistry, getSidebarRegistryVersion);
  const inspectorTabVersion = useSyncExternalStore(
    subscribeInspectorTabRegistry,
    getInspectorTabRegistryVersion,
  );
  const activeNavItem = useMemo(() => {
    void sidebarVersion;
    if (activeView === "chat") return undefined;
    return getSidebarNavItem(activeView);
  }, [activeView, sidebarVersion]);
  const customViewRenderer = activeNavItem?.renderView;

  const configuredModels = state.models.filter((m) => m.configured);
  const hasSessionContent =
    state.messages.length > 0 ||
    state.activeTurnText.length > 0 ||
    state.activeTools.length > 0 ||
    state.pendingApprovals.length > 0 ||
    isRunning;
  const hasPluginInspectorTabs = useMemo(() => {
    void inspectorTabVersion;
    return getAllInspectorTabs().length > 0;
  }, [inspectorTabVersion]);
  const showInspectorToggle =
    activeView === "chat" &&
    (hasSessionContent || hasPluginInspectorTabs) &&
    (!pluginView || pluginView.view.presentation === "inline");
  const isInspectorVisible = inspectorOpen && activeView === "chat";
  const bannerError = state.error || uploadError || actionError;

  return (
    <div className="coco-ambient-canvas flex h-dvh overflow-hidden text-foreground">
      <Sidebar
        prefs={sidebarPrefs}
        onChangePrefs={handleChangeSidebarPrefs}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        sessions={state.sessions}
        folders={folders}
        activeSessionId={state.sessionId}
        activeView={activeView}
        onSelectView={(nextView) => {
          setActiveView(nextView);
          setUploadError(null);
          setActionError(null);
          clearDrag();
        }}
        searchOpen={searchOpen}
        onSetSearchOpen={setSearchOpen}
        hasConfiguredModel={configuredModels.length > 0}
        onOpenSettings={openSettings}
        onCreateSession={onCreateSession}
        onSelectSession={onSelectSession}
        onRenameSession={onRenameSession}
        onArchiveSession={onArchiveSession}
        onPinSession={onPinSession}
        onDeleteSession={onDeleteSession}
        onMarkAllRead={onMarkAllRead}
        onCreateFolder={onCreateFolder}
        onRenameFolder={onRenameFolder}
        onToggleFolderCollapsed={onToggleFolderCollapsed}
        onDeleteFolder={onDeleteFolder}
      />

      {/* biome-ignore lint/a11y/noStaticElementInteractions: Window-level file drop zone */}
      <div
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
        onDragEnter={handleDragEnter}
        onDragOver={(e) => {
          if (activeView === "chat" && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <ChatHeader
          sessionId={state.sessionId}
          sessionTitle={state.sessionTitle}
          viewTitle={
            activeView !== "chat" && !activeNavItem?.hideHeaderTitle
              ? activeNavItem?.label
              : undefined
          }
          status={state.status}
          connected={state.connected}
          sidebarCollapsed={sidebarPrefs.collapsed}
          inspectorOpen={isInspectorVisible}
          showInspectorToggle={showInspectorToggle}
          showSessionTitle={activeView === "chat" && hasSessionContent}
          backgroundActivity={backgroundActivity}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onExpandSidebar={() => handleChangeSidebarPrefs({ ...sidebarPrefs, collapsed: false })}
          onCreateSession={onCreateSession}
          onRenameSession={onRenameSession}
          onOpenInspector={() => setInspectorOpen(true)}
        />

        {bannerError && (
          <div className="absolute inset-x-0 top-11 z-20 mx-4 sm:mx-8">
            <Alert variant="destructive" className="backdrop-blur-md">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription data-text-selectable className="break-words">
                {bannerError}
              </AlertDescription>
              <AlertAction>
                <button
                  type="button"
                  aria-label="关闭错误提示"
                  onClick={() => {
                    setUploadError(null);
                    setActionError(null);
                    onClearError?.();
                  }}
                  className="shrink-0 rounded p-0.5 text-destructive/80 hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </AlertAction>
            </Alert>
          </div>
        )}

        {activeView === "chat" && (
          <PinnedMessageBanner
            pinnedHistoryId={state.pinnedHistoryId}
            messages={state.messages}
            fullWidth={appPrefs.fullWidth}
            onScrollToMessage={scrollToMessage}
            onUnpin={handleUnpinMessage}
          />
        )}

        {activeView === "chat" || !customViewRenderer ? (
          <ChatViewLayout
            target={pluginView}
            close={() => setOpened((current) => (current === pluginView ? null : current))}
          >
            <MessageTranscript
              state={state}
              isRunning={isRunning}
              fullWidth={appPrefs.fullWidth}
              foldCompletedTurns={appPrefs.foldCompletedTurns}
              topPaddingPx={hasPinnedBanner ? 92 : 56}
              bottomPaddingPx={Math.max(116, composerHeight + 20)}
              highlightedMessageId={highlightedMessageId}
              scrollContainerRef={scrollContainerRef}
              endRef={endRef}
              onScroll={handleScroll}
              onAction={handleSafeAction}
              onResolveApproval={onResolveApproval}
              onEditScheduleDraft={handleOpenScheduleDraft}
              onContinueAfterRestart={() => void onSend("继续", { mode: "auto" })}
              onRetryLastFailed={lastUserMessage ? handleRetryLastFailed : undefined}
              onEditLastFailed={lastUserMessage ? handleEditLastFailed : undefined}
              onTogglePinMessage={onPinMessage ? handleTogglePinMessage : undefined}
              onQuoteMessage={handleQuoteMessage}
              onScrollToMessage={scrollToMessage}
              onFork={onForkSession ? handleFork : undefined}
            />

            <MessageRail
              messages={state.messages}
              scrollContainerRef={scrollContainerRef}
              topOffsetPx={hasPinnedBanner ? 92 : 56}
              bottomOffsetPx={Math.max(116, composerHeight + 20)}
              onScrollToMessage={scrollToMessage}
            />

            <SelectionQuoteTooltip
              containerRef={scrollContainerRef}
              onAddQuote={(quote) => {
                addQuote(state.sessionId, quote);
                textareaRef.current?.focus();
              }}
              onSendWithQuote={(quote, question) => {
                void onSend(question, {
                  mode: isRunning ? sendMode : "auto",
                  quotes: [quote],
                  enabledMcpServers,
                });
              }}
            />

            {showScrollToLatest && (
              <div
                style={{ bottom: `${Math.max(96, composerHeight + 12)}px` }}
                className="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
              >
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

            <Composer
              sessionId={state.sessionId}
              onManageProviders={() => openSettings("providers")}
              fullWidth={appPrefs.fullWidth}
              input={input}
              onChangeInput={setInput}
              attachments={attachments}
              onRemoveAttachment={(attachmentId) =>
                setSessionAttachments(state.sessionId, (prev) =>
                  prev.filter((item) => item.attachmentId !== attachmentId),
                )
              }
              quotes={quotes}
              onRemoveQuote={removeQuote}
              editingQueuedId={editingQueuedId}
              editingQueuedIndex={editingQueuedIndex}
              onCancelEditQueued={handleCancelEditQueued}
              uploading={uploading}
              sending={sending}
              isRunning={isRunning}
              sendMode={sendMode}
              onChangeSendMode={setSendMode}
              queuedMessages={state.queuedMessages}
              onDispatchQueued={onDispatchQueued}
              onWithdrawQueued={handleWithdrawToDraft}
              onReorderQueued={onReorderQueued}
              onStartEditQueued={onUpdateQueued ? handleStartEditQueued : undefined}
              onRemoveQueued={onRemoveQueued}
              configuredModels={configuredModels}
              activeModel={state.activeModel}
              onSelectModel={onSelectModel}
              enabledMcpServers={enabledMcpServers}
              onChangeEnabledMcpServers={handleChangeEnabledMcpServers}
              onUploadFiles={uploadFiles}
              onStop={onStop}
              onSubmit={handleSubmit}
              onHeightChange={setComposerHeight}
              textareaRef={textareaRef}
              fileInputRef={fileInputRef}
            />
          </ChatViewLayout>
        ) : (
          <Suspense fallback={<ViewFallback />}>
            {customViewRenderer({
              sessions: state.sessions,
              models: configuredModels,
              onSelectSession: async (sessionId) => {
                setActiveView("chat");
                await onSelectSession(sessionId);
              },
              onOpenSettings: openSettings,
            })}
          </Suspense>
        )}

        {dragActive && activeView === "chat" && (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-background/45 backdrop-blur-md">
            <div className="coco-glass-sheet flex flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-indicator/60 px-10 py-8 text-center">
              <Upload className="h-7 w-7 text-indicator" />
              <div className="text-body font-medium text-foreground">释放文件以添加到对话</div>
              <div className="text-footnote text-muted-foreground">支持上传多个文件到当前会话</div>
            </div>
          </div>
        )}
      </div>

      <InspectorPanel
        open={isInspectorVisible}
        onClose={() => setInspectorOpen(false)}
        state={state}
        onPinSession={onPinSession}
        onArchiveSession={onArchiveSession}
        onSendPrompt={(text) => {
          setActiveView("chat");
          void onSend(text, {
            mode: isRunning ? sendMode : "auto",
            enabledMcpServers,
          });
        }}
        onSelectView={(nextView) => {
          setActiveView(nextView);
          setUploadError(null);
          setActionError(null);
          clearDrag();
        }}
      />

      <CommandSearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        sessions={state.sessions}
        activeSessionId={state.sessionId}
        onSelectSession={(sessionId) => void onSelectSession(sessionId)}
        onCreateSession={() => void onCreateSession()}
        onSelectView={(nextView) => {
          setActiveView(nextView);
          setUploadError(null);
          setActionError(null);
          clearDrag();
        }}
        onOpenSettings={openSettings}
      />

      {activeScheduleApproval?.scheduleDraft && (
        <Suspense fallback={null}>
          <ScheduleDialog
            key={`draft:${activeScheduleApproval.approvalId}`}
            open
            mode={activeScheduleApproval.scheduleDraft.mode === "update" ? "edit" : "create"}
            job={null}
            draft={activeScheduleApproval.scheduleDraft}
            sessions={state.sessions}
            models={configuredModels}
            runs={[]}
            loadingRuns={false}
            loadFailed={false}
            busyId={null}
            nowMs={Date.now()}
            onClose={() => handleDismissScheduleDraft(activeScheduleApproval.approvalId)}
            onSave={(input) => handleSaveScheduleDraft(activeScheduleApproval.approvalId, input)}
            onToggleEnabled={async () => {}}
            onTrigger={async () => false}
            onDelete={async () => {}}
            onOpenRun={() => {}}
            onRetryRuns={() => {}}
            onManageProviders={() => openSettings("providers")}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            open={settingsOpen}
            initialTab={settingsDestination}
            onClose={closeSettings}
            theme={theme}
            onChangeTheme={handleChangeTheme}
            appPrefs={appPrefs}
            onChangeAppPrefs={onChangeAppPrefs}
            sidebarPrefs={sidebarPrefs}
            onChangeSidebarPrefs={handleChangeSidebarPrefs}
            onProvidersChanged={onRefresh}
          />
        </Suspense>
      )}

      {DevGenUIDevtools && (
        <Suspense fallback={null}>
          <DevGenUIDevtools state={state} pluginView={pluginView} />
        </Suspense>
      )}
    </div>
  );
}
