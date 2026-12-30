import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CocoState,
  initialCocoState,
  reduceCocoEvent,
  sortSessions,
  upsertSession,
} from "@/hooks/coco-state";
import { useCocoStream } from "@/hooks/useCocoStream";
import { useSessionSnapshot } from "@/hooks/useSessionSnapshot";
import type { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import {
  type AttachmentRef,
  type ClientCapabilities,
  type CocoEvent,
  orpc,
  type QueuedMessage,
  type UiActionPayload,
  type UiActionStateDto,
} from "@/lib/orpc";

export type { CocoState } from "@/hooks/coco-state";

export const DEFAULT_CAPABILITIES: ClientCapabilities = { genui: "openui" };

export function useCoco() {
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
  const creatingSessionRef = useRef(false);
  const stateRef = useRef<CocoState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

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

  const clearError = useCallback(() => {
    setState((prev) => (prev.error ? { ...prev, error: null } : prev));
  }, []);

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
    [],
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

  const createSession = useCallback(async () => {
    if (creatingSessionRef.current) return;
    const current = stateRef.current;
    const isCurrentEmpty =
      Boolean(current.sessionId) &&
      current.status === "idle" &&
      current.messages.length === 0 &&
      current.activeTurnText.length === 0 &&
      current.activeTools.length === 0 &&
      current.pendingApprovals.length === 0 &&
      current.queuedMessages.length === 0;
    if (isCurrentEmpty) return;

    const existingEmpty = current.sessions.find(
      (s) =>
        !s.archived &&
        !s.pinned &&
        s.status === "idle" &&
        !s.unread &&
        s.messageCount === 0 &&
        s.title === "新对话",
    );
    if (existingEmpty) {
      await selectSession(existingEmpty.sessionId);
      return;
    }

    creatingSessionRef.current = true;
    const request = beginSnapshot();
    try {
      const res = await runAction(() => orpc.session.create({}), "创建新对话失败");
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
  }, [runAction, selectSession, beginSnapshot, cancelSnapshot, commitSnapshot]);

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
    [runAction],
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
    [runAction],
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
    [runAction],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      const res = await runAction(() => orpc.session.delete({ sessionId }), "删除对话失败");
      if (!res) return;
      if (sessionId === activeSessionIdRef.current) {
        activeSessionIdRef.current = res.nextSessionId;
        await runAction(() => loadSnapshotAndModels(res.nextSessionId), "刷新对话失败");
      } else {
        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.filter((s) => s.sessionId !== sessionId),
        }));
      }
    },
    [runAction, loadSnapshotAndModels, activeSessionIdRef],
  );

  const send = useCallback(
    async (
      text: string,
      options?: {
        mode?: "auto" | "steer" | "follow_up" | "interrupt";
        attachments?: AttachmentRef[];
      },
    ): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.send({
            expectedModel: stateRef.current.activeModel,
            sessionId: activeSessionIdRef.current || undefined,
            text,
            attachments: options?.attachments,
            mode: options?.mode ?? "auto",
            capabilities: DEFAULT_CAPABILITIES,
            clientRequestId: crypto.randomUUID(),
          }),
        "发送消息失败",
      );
      return Boolean(res?.accepted);
    },
    [runAction, activeSessionIdRef],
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
    [runAction, activeSessionIdRef],
  );

  const dispatchQueued = useCallback(
    async (itemId: string, mode: "auto" | "interrupt" = "auto"): Promise<boolean> => {
      const res = await runAction(
        () =>
          orpc.chat.dispatchQueued({
            sessionId: activeSessionIdRef.current || undefined,
            itemId,
            mode,
            capabilities: DEFAULT_CAPABILITIES,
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
    async (provider: typeof DEFAULT_PROVIDER_ID, modelId: string) => {
      const { models, activeModel } = stateRef.current;
      const connectionId = models.find(
        (m) => m.provider === provider && m.modelId === modelId,
      )?.connectionId;
      const changed = !!activeModel && activeModel.connectionId !== connectionId;
      if (
        changed &&
        !window.confirm("切换后，将使用新的连接计费，并向其发送对话上下文。确定切换？")
      )
        return;
      await runAction(
        () =>
          orpc.model.select({
            provider,
            modelId,
            connectionId,
            confirmConnectionChange: changed,
            sessionId: activeSessionIdRef.current,
          }),
        "切换模型失败",
      );
    },
    [runAction, activeSessionIdRef],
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
            capabilities: DEFAULT_CAPABILITIES,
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

  return {
    state,
    retryConnect: initialize,
    clearError,
    createSession,
    selectSession,
    renameSession,
    archiveSession,
    pinSession,
    deleteSession,
    send,
    withdrawQueued,
    dispatchQueued,
    stop,
    reset,
    selectModel,
    resolveApproval,
    submitUiAction,
    uploadFile,
    refresh: () => loadSnapshotAndModels(),
  };
}
