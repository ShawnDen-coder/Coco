import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { installedWidgets } from "@/genui/library";
import {
  type CocoState,
  initialCocoState,
  reduceCocoEvent,
  sortSessions,
  upsertSession,
} from "@/hooks/coco-state";
import { useCocoStream } from "@/hooks/useCocoStream";
import { useSessionSnapshot } from "@/hooks/useSessionSnapshot";
import { listAppViewRoutes } from "@/lib/app-views";
import { getErrorMessage } from "@/lib/errors";
import {
  type AttachmentRef,
  type ClientCapabilities,
  type CocoEvent,
  type ForkSessionResult,
  type MessageQuote,
  orpc,
  type QueuedMessage,
  type SelectModelInput,
  type UiActionPayload,
  type UiActionStateDto,
  type UpdateQueuedResult,
  type WorkspaceFolderDto,
} from "@/lib/orpc";
import { readSessionMcpSelection, writeSessionMcpSelection } from "@/lib/session-mcp";

export type { CocoState } from "@/hooks/coco-state";

export const DEFAULT_CAPABILITIES: ClientCapabilities = { genui: "openui" };

function sessionCapabilities(enabledMcpServers?: string[]): ClientCapabilities {
  return {
    ...DEFAULT_CAPABILITIES,
    widgets: installedWidgets(),
    appViews: listAppViewRoutes(),
    enabledMcpServers,
  };
}

function useCocoConnection() {
  const [state, setState] = useState<CocoState>(initialCocoState);
  const {
    activeSessionIdRef,
    lastSeqRef,
    streamGeneration,
    beginSnapshot,
    cancelSnapshot,
    commitSnapshot,
    acceptEvent,
  } = useSessionSnapshot(setState);
  const streamAbortRef = useRef<AbortController | null>(null);

  const loadSnapshotAndModels = useCallback(
    async (targetSessionId?: string) => {
      const request = beginSnapshot();
      try {
        const requestedSessionId = targetSessionId ?? (activeSessionIdRef.current || undefined);
        const [snapshot, models, sessions] = await Promise.all([
          orpc.chat.getSnapshot(requestedSessionId ? { sessionId: requestedSessionId } : undefined),
          orpc.model.list(),
          orpc.session.list(),
        ]);
        const uiStates = await orpc.action
          .listUiStates({ sessionId: snapshot.sessionId })
          .catch(() => [] as UiActionStateDto[]);
        commitSnapshot(request, snapshot, uiStates, (prev) => ({
          ...prev,
          models,
          sessions: sortSessions(sessions),
        }));
      } finally {
        cancelSnapshot(request);
      }
    },
    [activeSessionIdRef, beginSnapshot, cancelSnapshot, commitSnapshot],
  );

  const refreshSessions = useCallback(async () => {
    const sessions = await orpc.session.list();
    setState((prev) => ({ ...prev, sessions: sortSessions(sessions) }));
  }, []);

  const applyEvent = useCallback(
    (event: CocoEvent) => {
      if (event.type === "resync_required") {
        void loadSnapshotAndModels();
        return;
      }

      if (!acceptEvent(event)) return;
      if (event.type === "turn_failure" && event.failure?.reason === "prompt_failed") {
        void loadSnapshotAndModels().catch(() => {});
      }
      if (event.type === "session_reset") {
        setState((prev) => reduceCocoEvent(prev, event));
        void refreshSessions();
        return;
      }

      if (
        event.type === "turn_end" &&
        (!event.sessionId || event.sessionId === activeSessionIdRef.current) &&
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        const sid = activeSessionIdRef.current;
        if (sid) {
          void orpc.session.markRead({ sessionId: sid }).catch(() => {});
        }
      }

      setState((prev) => reduceCocoEvent(prev, event));
    },
    [acceptEvent, activeSessionIdRef, loadSnapshotAndModels, refreshSessions],
  );

  const initialize = useCallback(async () => {
    setState((prev) => ({ ...prev, startup: "loading", error: null }));
    try {
      await loadSnapshotAndModels();
    } catch (err) {
      setState((prev) => ({
        ...prev,
        startup: "failed",
        error: getErrorMessage(err, "本地运行时连接失败"),
      }));
    }
  }, [loadSnapshotAndModels]);
  useEffect(() => {
    void initialize();
  }, [initialize]);

  const handleConnectionChange = useCallback((connected: boolean) => {
    setState((prev) => (prev.connected === connected ? prev : { ...prev, connected }));
  }, []);

  useCocoStream({
    enabled: state.startup === "ready",
    streamGeneration,
    lastSeqRef,
    activeSessionIdRef,
    streamAbortRef,
    applyEvent,
    loadSnapshotAndModels,
    onConnectionChange: handleConnectionChange,
  });
  return {
    state,
    setState,
    activeSessionIdRef,
    beginSnapshot,
    cancelSnapshot,
    commitSnapshot,

    loadSnapshotAndModels,
    initialize,
  };
}
export function useCoco() {
  const {
    state,
    setState,
    activeSessionIdRef,
    beginSnapshot,
    cancelSnapshot,
    commitSnapshot,

    loadSnapshotAndModels,
    initialize,
  } = useCocoConnection();
  const creatingSessionRef = useRef(false);
  const stateRef = useRef<CocoState>(state);
  const [folders, setFolders] = useState<WorkspaceFolderDto[]>([]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (state.startup !== "ready") return;
    let cancelled = false;
    void orpc.folder
      .list()
      .then((list) => {
        if (!cancelled) setFolders(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [state.startup]);

  const clearError = useCallback(() => {
    setState((prev) => (prev.error ? { ...prev, error: null } : prev));
  }, [setState]);

  const runAction = useCallback(
    async <T>(fn: () => Promise<T>, fallbackMessage: string): Promise<T | undefined> => {
      try {
        setState((prev) => (prev.error ? { ...prev, error: null } : prev));
        return await fn();
      } catch (err) {
        const message = getErrorMessage(err, fallbackMessage);
        setState((prev) => ({
          ...prev,
          error: message,
        }));
        return undefined;
      }
    },
    [setState],
  );

  const selectSession = useCallback(
    async (sessionId: string) => {
      if (sessionId === activeSessionIdRef.current) return;
      const request = beginSnapshot();
      try {
        const snapshot = await runAction(() => orpc.session.select({ sessionId }), "切换对话失败");
        if (!snapshot) return;
        const uiStates = await orpc.action
          .listUiStates({ sessionId: snapshot.sessionId })
          .catch(() => [] as UiActionStateDto[]);
        commitSnapshot(request, snapshot, uiStates, (prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.sessionId === snapshot.sessionId ? { ...s, unread: false } : s,
          ),
        }));
      } finally {
        cancelSnapshot(request);
      }
    },
    [activeSessionIdRef, beginSnapshot, cancelSnapshot, commitSnapshot, runAction],
  );

  const createSession = useCallback(
    async (groupId?: string) => {
      if (creatingSessionRef.current) return;
      creatingSessionRef.current = true;
      const request = beginSnapshot();
      try {
        const res = await runAction(
          () => orpc.session.create(groupId ? { groupId } : { reuseEmpty: true }),
          "创建新对话失败",
        );
        if (!res) return;
        const snapshot = await runAction(
          () => orpc.chat.getSnapshot({ sessionId: res.sessionId }),
          "加载新对话失败",
        );
        if (snapshot)
          commitSnapshot(request, snapshot, [], (prev) => ({
            ...prev,
            sessions: upsertSession(prev.sessions, res.session),
          }));
      } finally {
        cancelSnapshot(request);
        creatingSessionRef.current = false;
      }
    },
    [runAction, beginSnapshot, cancelSnapshot, commitSnapshot],
  );

  const renameSession = useCallback(
    async (sessionId: string, title: string) => {
      const updated = await runAction(
        () => orpc.session.rename({ sessionId, title }),
        "重命名失败",
      );
      if (updated) {
        setState((prev) => ({
          ...prev,
          sessions: upsertSession(prev.sessions, updated),
          ...(prev.sessionId === updated.sessionId ? { sessionTitle: updated.title } : {}),
        }));
      }
    },
    [runAction, setState],
  );

  const archiveSession = useCallback(
    async (sessionId: string, archived: boolean) => {
      const updated = await runAction(
        () => orpc.session.archive({ sessionId, archived }),
        archived ? "归档失败" : "恢复失败",
      );
      if (updated) {
        setState((prev) => ({
          ...prev,
          sessions: upsertSession(prev.sessions, updated),
        }));
      }
    },
    [runAction, setState],
  );

  const pinSession = useCallback(
    async (sessionId: string, pinned: boolean) => {
      const updated = await runAction(
        () => orpc.session.pin({ sessionId, pinned }),
        pinned ? "置顶失败" : "取消置顶失败",
      );
      if (updated) {
        setState((prev) => ({
          ...prev,
          sessions: upsertSession(prev.sessions, updated),
        }));
      }
    },
    [runAction, setState],
  );

  const markAllRead = useCallback(async () => {
    const unreadIds = state.sessions.filter((s) => !s.archived && s.unread).map((s) => s.sessionId);
    if (unreadIds.length === 0) return;
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) => (s.unread ? { ...s, unread: false } : s)),
    }));
    await Promise.allSettled(unreadIds.map((sessionId) => orpc.session.markRead({ sessionId })));
  }, [state.sessions, setState]);

  const createFolder = useCallback(
    async (name: string): Promise<WorkspaceFolderDto | undefined> => {
      const created = await runAction(() => orpc.folder.create({ name }), "创建文件夹失败");
      if (created) setFolders((prev) => [...prev, created]);
      return created;
    },
    [runAction],
  );

  const renameFolder = useCallback(
    async (folderId: string, name: string) => {
      const updated = await runAction(
        () => orpc.folder.rename({ folderId, name }),
        "重命名文件夹失败",
      );
      if (updated) {
        setFolders((prev) => prev.map((f) => (f.folderId === folderId ? updated : f)));
      }
    },
    [runAction],
  );

  const toggleFolderCollapsed = useCallback(
    async (folderId: string, collapsed: boolean) => {
      setFolders((prev) => prev.map((f) => (f.folderId === folderId ? { ...f, collapsed } : f)));
      const updated = await runAction(
        () => orpc.folder.setCollapsed({ folderId, collapsed }),
        "更新文件夹状态失败",
      );
      if (updated) {
        setFolders((prev) => prev.map((f) => (f.folderId === folderId ? updated : f)));
      }
    },
    [runAction],
  );

  const deleteFolder = useCallback(
    async (folderId: string) => {
      const res = await runAction(() => orpc.folder.delete({ folderId }), "删除文件夹失败");
      if (res?.ok) {
        setFolders((prev) => prev.filter((f) => f.folderId !== folderId));
        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.groupId === folderId ? { ...s, groupId: undefined } : s,
          ),
        }));
      }
    },
    [runAction, setState],
  );

  const moveSessionToFolder = useCallback(
    async (sessionId: string, folderId: string | null) => {
      const updated = await runAction(
        () => orpc.session.moveToFolder({ sessionId, folderId }),
        "移动对话失败",
      );
      if (updated) {
        setState((prev) => ({
          ...prev,
          sessions: upsertSession(prev.sessions, updated),
        }));
      }
    },
    [runAction, setState],
  );

  const pinMessage = useCallback(
    async (historyId: string | null) => {
      const sessionId = activeSessionIdRef.current;
      if (!sessionId) return;
      const res = await runAction(
        () => orpc.session.pinMessage({ sessionId, historyId }),
        historyId ? "置顶消息失败" : "取消置顶消息失败",
      );
      if (res?.ok) {
        setState((prev) =>
          prev.sessionId === sessionId ? { ...prev, pinnedHistoryId: res.historyId } : prev,
        );
      }
    },
    [runAction, activeSessionIdRef, setState],
  );

  const forkSession = useCallback(
    async (
      upToMessageId: string,
      mode: "branch" | "text",
      options?: { beforeMessage?: boolean; prefillUserText?: string; title?: string },
    ): Promise<ForkSessionResult | undefined> => {
      const sourceSessionId = activeSessionIdRef.current;
      if (!sourceSessionId) return undefined;
      const request = beginSnapshot();
      try {
        const res = await runAction(
          () =>
            orpc.session.fork({
              sessionId: sourceSessionId,
              upToMessageId,
              mode,
              title: options?.title,
              beforeMessage: options?.beforeMessage,
              prefillUserText: options?.prefillUserText,
            }),
          "分叉会话失败",
        );
        if (!res) return undefined;
        const snapshot = await runAction(
          () => orpc.chat.getSnapshot({ sessionId: res.sessionId }),
          "加载分叉会话失败",
        );
        if (snapshot) {
          commitSnapshot(request, snapshot, [], (prev) => ({
            ...prev,
            sessions: upsertSession(prev.sessions, res.session),
          }));
        }
        return res;
      } finally {
        cancelSnapshot(request);
      }
    },
    [activeSessionIdRef, beginSnapshot, cancelSnapshot, commitSnapshot, runAction],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      const res = await runAction(() => orpc.session.delete({ sessionId }), "删除对话失败");
      if (!res) return;
      writeSessionMcpSelection(sessionId, undefined);
      if (sessionId === activeSessionIdRef.current) {
        // Let commitSnapshot update activeSessionIdRef only after the replacement snapshot loads.
        await runAction(() => loadSnapshotAndModels(res.nextSessionId), "刷新对话失败");
      } else {
        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.filter((s) => s.sessionId !== sessionId),
        }));
      }
    },
    [runAction, loadSnapshotAndModels, activeSessionIdRef, setState],
  );

  const send = useCallback(
    async (
      text: string,
      options?: {
        mode?: "auto" | "steer" | "follow_up" | "interrupt";
        attachments?: AttachmentRef[];
        quotes?: MessageQuote[];
        enabledMcpServers?: string[];
      },
    ): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.send({
            expectedModel: stateRef.current.activeModel,
            sessionId: activeSessionIdRef.current || undefined,
            text,
            attachments: options?.attachments,
            quotes: options?.quotes,
            mode: options?.mode ?? "auto",
            capabilities: sessionCapabilities(options?.enabledMcpServers),
            clientRequestId: crypto.randomUUID(),
          }),
        "发送消息失败",
      );
      return Boolean(res?.accepted);
    },
    [runAction, activeSessionIdRef],
  );

  const reorderQueued = useCallback(
    async (itemId: string, targetIndex: number): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.reorderQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
            targetIndex,
          }),
        "调整队列顺序失败",
      );
      if (res && !res.ok && res.outcome === "already_started") {
        setState((prev) => ({ ...prev, error: "该消息已开始执行，无法调整顺序" }));
      }
      return Boolean(res?.ok);
    },
    [runAction, activeSessionIdRef, setState],
  );

  const updateQueued = useCallback(
    async (itemId: string, text: string): Promise<UpdateQueuedResult | undefined> => {
      return runAction(
        () =>
          orpc.chat.updateQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
            text,
          }),
        "更新排队消息失败",
      );
    },
    [runAction, activeSessionIdRef],
  );

  const removeQueued = useCallback(
    async (itemId: string): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.removeQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
          }),
        "删除排队消息失败",
      );
      if (res && !res.ok && res.outcome === "already_started") {
        setState((prev) => ({ ...prev, error: "该消息已开始执行，无法删除" }));
      }
      return Boolean(res?.ok);
    },
    [runAction, activeSessionIdRef, setState],
  );

  const withdrawQueued = useCallback(
    async (itemId: string): Promise<QueuedMessage | undefined> => {
      const res = await runAction(
        () =>
          orpc.chat.withdrawQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
          }),
        "撤回排队消息失败",
      );
      if (!res?.ok) {
        if (res?.outcome === "already_started") {
          setState((prev) => ({ ...prev, error: "该消息已开始执行，无法撤回" }));
        }
        return undefined;
      }
      return res.item;
    },
    [runAction, activeSessionIdRef, setState],
  );

  const dispatchQueued = useCallback(
    async (itemId: string, mode: "auto" | "interrupt" = "auto"): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.dispatchQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
            mode,
            capabilities: sessionCapabilities(readSessionMcpSelection(activeSessionIdRef.current)),
          }),
        "发送排队消息失败",
      );
      return Boolean(res?.accepted);
    },
    [runAction, activeSessionIdRef],
  );

  const stop = useCallback(async () => {
    await runAction(
      () => orpc.chat.stop({ sessionId: activeSessionIdRef.current || undefined }),
      "停止失败",
    );
  }, [runAction, activeSessionIdRef]);

  const reset = useCallback(async () => {
    await createSession();
  }, [createSession]);

  const selectModel = useCallback(
    async (selection: SelectModelInput) => {
      await runAction(() => orpc.model.select(selection), "切换模型失败");
    },
    [runAction],
  );

  const resolveApproval = useCallback(
    async (approvalId: string, decision: "approve" | "deny") => {
      await runAction(
        () =>
          orpc.action.submit({
            kind: "approval",
            sessionId: activeSessionIdRef.current || undefined,
            id: approvalId,
            payload: { decision },
          }),
        "提交审批失败",
      );
    },
    [runAction, activeSessionIdRef],
  );

  const submitUiAction = useCallback(
    async (payload: UiActionPayload) => {
      await runAction(
        () =>
          orpc.action.submit({
            kind: "ui_action",
            sessionId: activeSessionIdRef.current || undefined,
            id: payload.id,
            capabilities: sessionCapabilities(readSessionMcpSelection(activeSessionIdRef.current)),
            payload: {
              actionType: payload.actionType,
              label: payload.label,
              params: payload.params,
              formState: payload.formState,
            },
          }),
        "提交操作失败",
      );
    },
    [runAction, activeSessionIdRef],
  );

  const uploadFile = useCallback(
    (file: File): Promise<AttachmentRef> => orpc.chat.importAttachment({ file }),
    [],
  );

  const refresh = useCallback(() => loadSnapshotAndModels(), [loadSnapshotAndModels]);

  return useMemo(
    () => ({
      state,
      folders,
      retryConnect: initialize,
      clearError,
      createSession,
      selectSession,
      renameSession,
      archiveSession,
      pinSession,
      markAllRead,
      createFolder,
      renameFolder,
      toggleFolderCollapsed,
      deleteFolder,
      moveSessionToFolder,
      pinMessage,
      forkSession,
      deleteSession,
      send,
      withdrawQueued,
      reorderQueued,
      updateQueued,
      removeQueued,
      dispatchQueued,
      stop,
      reset,
      selectModel,
      resolveApproval,
      submitUiAction,
      uploadFile,
      refresh,
    }),
    [
      state,
      folders,
      initialize,
      clearError,
      createSession,
      selectSession,
      renameSession,
      archiveSession,
      pinSession,
      markAllRead,
      createFolder,
      renameFolder,
      toggleFolderCollapsed,
      deleteFolder,
      moveSessionToFolder,
      pinMessage,
      forkSession,
      deleteSession,
      send,
      withdrawQueued,
      reorderQueued,
      updateQueued,
      removeQueued,
      dispatchQueued,
      stop,
      reset,
      selectModel,
      resolveApproval,
      submitUiAction,
      uploadFile,
      refresh,
    ],
  );
}
