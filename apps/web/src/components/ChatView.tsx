import { AlertCircle, ArrowDown, Upload, X } from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CommandSearchDialog } from "@/components/CommandSearchDialog";
import { ChatHeader } from "@/components/chat/ChatHeader";
import { Composer } from "@/components/chat/Composer";
import { MessageTranscript } from "@/components/chat/MessageTranscript";
import { useChatDrafts } from "@/components/chat/useChatDrafts";
import { InspectorPanel } from "@/components/InspectorPanel";
import { ViewPaneSkeleton } from "@/components/skeletons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import type { CocoState } from "@/hooks/useCoco";
import { createActionDispatcher } from "@/lib/actions";
import type { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import { type AttachmentRef, orpc, type QueuedMessage, type UiActionPayload } from "@/lib/orpc";
import { type AppPreferences, loadAppPreferences, saveAppPreferences } from "@/lib/preferences";
import { applyThemePreference, readThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { SettingsTabId } from "@/settings/SettingsDialog";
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

function ViewFallback() {
  return <ViewPaneSkeleton />;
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
  onClearError,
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
  onClearError?: () => void;
  onLogout: () => Promise<void>;
  onCreateSession: () => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
}) {
  const [appPrefs, setAppPrefs] = useState<AppPreferences>(() => loadAppPreferences());
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPreferences>(() =>
    loadSidebarPreferences(),
  );
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [activeView, setActiveView] = useState<WorkspaceView>("chat");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("preferences");
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [composerHeight, setComposerHeight] = useState(116);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragCounterRef = useRef(0);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const pinnedToBottomRef = useRef(true);
  const scrollBySessionRef = useRef<Record<string, { top: number; pinned: boolean }>>({});
  const endRef = useRef<HTMLDivElement>(null);

  const {
    input,
    attachments,
    sendMode,
    setInput,
    setDraftForSession,
    setSessionAttachments,
    setSendMode,
    consumeSubmitted,
    prependDraft,
  } = useChatDrafts(state.sessionId, appPrefs.defaultSendMode);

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

  useEffect(() => {
    document.documentElement.dataset.fontSize = appPrefs.fontSize;
  }, [appPrefs.fontSize]);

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
          "action.runUi": async (params, action) => {
            const actionId =
              action?.actionId ??
              (typeof params?.actionId === "string" ? params.actionId : undefined);
            const actionType =
              action?.operationId ??
              (typeof params?.actionType === "string" ? params.actionType : undefined);
            if (!actionId || !actionType || !state.sessionId) {
              return undefined;
            }
            const rawParams =
              action?.params ??
              (params?.params && typeof params.params === "object"
                ? (params.params as Record<string, unknown>)
                : undefined);
            return await orpc.action.runUi({
              sessionId: state.sessionId,
              actionId,
              actionType,
              cardId: action?.cardId,
              operationId: action?.operationId,
              targetScope: action?.targetScope,
              entityUris: action?.entityUris,
              expectedPreimageHash: action?.expectedPreimageHash,
              approvalId: action?.approvalId,
              label: action?.label,
              params: rawParams,
            });
          },
        },
      }),
    [onSubmitUiAction, setDraftForSession, state.sessionId],
  );

  const prevSessionIdRef = useRef(state.sessionId);
  useEffect(() => {
    if (prevSessionIdRef.current !== state.sessionId) {
      setUploadError(null);
      setActionError(null);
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
      consumeSubmitted(targetSessionId, submittedText, submittedIds);
      if (!isRunning) {
        pinnedToBottomRef.current = true;
        setShowScrollToLatest(false);
      }
    } finally {
      setSending(false);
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
    prependDraft(targetSessionId, withdrawn.text);
    textareaRef.current?.focus();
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

  const handleSafeAction = (action: Parameters<typeof dispatchAction>[0]) => {
    setActionError(null);
    void dispatchAction(action).catch((err) => {
      setActionError(getErrorMessage(err, "执行操作失败"));
    });
  };

  const sidebarVersion = useSyncExternalStore(subscribeSidebarRegistry, getSidebarRegistryVersion);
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
  const showInspectorToggle = activeView === "chat" && hasSessionContent;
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
        activeSessionId={state.sessionId}
        activeView={activeView}
        onSelectView={(nextView) => {
          setActiveView(nextView);
          setUploadError(null);
          setActionError(null);
          setDragActive(false);
          dragCounterRef.current = 0;
        }}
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
          viewTitle={activeView !== "chat" ? activeNavItem?.label : undefined}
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

        {activeView === "chat" || !customViewRenderer ? (
          <>
            <MessageTranscript
              state={state}
              isRunning={isRunning}
              fullWidth={appPrefs.fullWidth}
              foldCompletedTurns={appPrefs.foldCompletedTurns}
              bottomPaddingPx={Math.max(116, composerHeight + 20)}
              scrollContainerRef={scrollContainerRef}
              endRef={endRef}
              onScroll={handleScroll}
              onAction={handleSafeAction}
              onResolveApproval={onResolveApproval}
              onContinueAfterRestart={() => void onSend("继续", { mode: "auto" })}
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
              fullWidth={appPrefs.fullWidth}
              input={input}
              onChangeInput={setInput}
              attachments={attachments}
              onRemoveAttachment={(attachmentId) =>
                setSessionAttachments(state.sessionId, (prev) =>
                  prev.filter((item) => item.attachmentId !== attachmentId),
                )
              }
              uploading={uploading}
              sending={sending}
              isRunning={isRunning}
              sendMode={sendMode}
              onChangeSendMode={setSendMode}
              queuedMessages={state.queuedMessages}
              onDispatchQueued={onDispatchQueued}
              onWithdrawQueued={handleWithdrawToDraft}
              configuredModels={configuredModels}
              activeModel={state.activeModel}
              onSelectModel={onSelectModel}
              onUploadFiles={uploadFiles}
              onStop={onStop}
              onSubmit={handleSubmit}
              onHeightChange={setComposerHeight}
              textareaRef={textareaRef}
              fileInputRef={fileInputRef}
            />
          </>
        ) : (
          <Suspense fallback={<ViewFallback />}>{customViewRenderer()}</Suspense>
        )}

        {dragActive && activeView === "chat" && (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-background/45 backdrop-blur-md">
            <div className="coco-glass-sheet flex flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-indicator/60 px-10 py-8 text-center">
              <Upload className="h-7 w-7 text-indicator" />
              <div className="text-sm font-medium text-foreground">释放文件以添加到对话</div>
              <div className="text-xs text-muted-foreground">支持上传多个文件到当前会话</div>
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
          setDragActive(false);
          dragCounterRef.current = 0;
        }}
        onOpenSettings={openSettings}
      />

      {settingsOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </div>
  );
}
