import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CocoState,
  initialCocoState,
  reduceCocoEvent,
  sortSessions,
  upsertSession,
} from "@/hooks/coco-state";
import { type DEFAULT_PROVIDER_ID, SSE_INITIAL_RETRY_MS, SSE_MAX_RETRY_MS } from "@/lib/constants";
import { getErrorMessage, isUnauthorizedError } from "@/lib/errors";
import {
  type AttachmentRef,
  type ClientCapabilities,
  type CocoEvent,
  type CocoSnapshot,
  orpc,
  type QueuedMessage,
  type UiActionPayload,
} from "@/lib/orpc";

export type { CocoState } from "@/hooks/coco-state";

// Flip to "openui" once @openuidev/react-lang and openui/SKILL.md are added.
export const DEFAULT_CAPABILITIES: ClientCapabilities = { genui: "none" };

function applySnapshotToState(prev: CocoState, snapshot: CocoSnapshot): CocoState {
  return {
    ...prev,
    authChecked: true,
    authenticated: true,
    sessionId: snapshot.sessionId,
    sessionTitle: snapshot.title,
    status: snapshot.status,
    messages: snapshot.messages,
    activeTurnId: snapshot.activeTurnId ?? "",
    activeTurnText: snapshot.activeTurnText,
    activeTurnThinking: snapshot.activeTurnThinking,
    activeTools: snapshot.activeTools,
    pendingApprovals: snapshot.pendingApprovals,
    queuedMessages: snapshot.queuedMessages ?? [],
    startingSince: snapshot.startingSince ?? null,
    lastTurnFailure: snapshot.lastTurnFailure ?? null,
    activeModel: snapshot.activeModel,
    serverEpoch: snapshot.serverEpoch ?? prev.serverEpoch,
    error: null,
  };
}

export function useCoco() {
  const [state, setState] = useState<CocoState>(initialCocoState);
  const [streamGeneration, setStreamGeneration] = useState(0);
  const lastSeqRef = useRef<number>(0);
  const serverEpochRef = useRef<number | null>(null);
  const activeSessionIdRef = useRef<string>("");
  const streamAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    activeSessionIdRef.current = state.sessionId;
  }, [state.sessionId]);

  const syncCursorFromSnapshot = useCallback((snapshot: CocoSnapshot) => {
    const incomingEpoch = snapshot.serverEpoch ?? 0;
    const epochChanged =
      serverEpochRef.current !== null && serverEpochRef.current !== incomingEpoch;
    serverEpochRef.current = incomingEpoch;
    lastSeqRef.current = snapshot.lastSeq;
    if (epochChanged) {
      setStreamGeneration((n) => n + 1);
    }
  }, []);

  const loadSnapshotAndModels = useCallback(
    async (targetSessionId?: string) => {
      const requestedSessionId = targetSessionId ?? (activeSessionIdRef.current || undefined);
      const [snapshot, models, sessions] = await Promise.all([
        orpc.chat.getSnapshot(requestedSessionId ? { sessionId: requestedSessionId } : undefined),
        orpc.model.list(),
        orpc.session.list(),
      ]);
      syncCursorFromSnapshot(snapshot);
      activeSessionIdRef.current = snapshot.sessionId;
      setState((prev) => ({
        ...applySnapshotToState(prev, snapshot),
        models,
        sessions: sortSessions(sessions),
      }));
    },
    [syncCursorFromSnapshot],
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

      if (event.seq <= lastSeqRef.current) {
        return;
      }
      lastSeqRef.current = event.seq;

      if (event.type === "session_reset") {
        activeSessionIdRef.current = event.sessionId;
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
    [loadSnapshotAndModels, refreshSessions],
  );

  // Initial auth check
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await orpc.auth.status();
        if (!active) return;
        if (res.authenticated) {
          setState((prev) => ({ ...prev, authRequired: res.authRequired }));
          await loadSnapshotAndModels();
        } else {
          setState((prev) => ({
            ...prev,
            authChecked: true,
            authenticated: false,
            authRequired: res.authRequired,
          }));
        }
      } catch (err) {
        if (!active) return;
        setState((prev) => ({
          ...prev,
          authChecked: true,
          error: getErrorMessage(err, "Failed to connect to server"),
        }));
      }
    })();
    return () => {
      active = false;
    };
  }, [loadSnapshotAndModels]);

  // Multiplexed SSE stream across all concurrent sessions with automatic reconnect
  useEffect(() => {
    if (!state.authenticated) return;
    // Reference streamGeneration so Biome recognizes the intentional reconnect trigger on epoch change.
    void streamGeneration;

    let cancelled = false;
    let attempt = 0;

    const connect = async () => {
      while (!cancelled) {
        const controller = new AbortController();
        streamAbortRef.current = controller;
        try {
          const iterator = await orpc.chat.subscribe(
            {
              afterSeq: lastSeqRef.current,
              focusSessionId: activeSessionIdRef.current || undefined,
            },
            { signal: controller.signal },
          );
          attempt = 0;
          setState((prev) => ({ ...prev, connected: true }));

          for await (const event of iterator) {
            if (cancelled) break;
            applyEvent(event);
          }
        } catch {
          if (cancelled || controller.signal.aborted) break;
        }

        if (cancelled) break;
        setState((prev) => ({ ...prev, connected: false }));
        attempt += 1;
        const delay = Math.min(SSE_INITIAL_RETRY_MS * 2 ** (attempt - 1), SSE_MAX_RETRY_MS);
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!cancelled) {
          try {
            await loadSnapshotAndModels();
          } catch {
            // Keep retrying
          }
        }
      }
    };

    void connect();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void loadSnapshotAndModels();
        const sid = activeSessionIdRef.current;
        if (sid) {
          void orpc.session.markRead({ sessionId: sid }).catch(() => {});
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      streamAbortRef.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // streamGeneration intentionally restarts the SSE loop cleanly when serverEpoch changes.
  }, [state.authenticated, streamGeneration, applyEvent, loadSnapshotAndModels]);

  const login = useCallback(
    async (token: string) => {
      setState((prev) => ({ ...prev, error: null }));
      await orpc.auth.login({ token });
      await loadSnapshotAndModels();
    },
    [loadSnapshotAndModels],
  );

  const logout = useCallback(async () => {
    const res = await orpc.auth.logout();
    if (res.authenticated) return;
    streamAbortRef.current?.abort();
    lastSeqRef.current = 0;
    activeSessionIdRef.current = "";
    setState({ ...initialCocoState, authChecked: true, authenticated: false, authRequired: true });
  }, []);

  const runAction = useCallback(
    async <T>(fn: () => Promise<T>, fallbackMessage: string): Promise<T | undefined> => {
      try {
        setState((prev) => (prev.error ? { ...prev, error: null } : prev));
        return await fn();
      } catch (err) {
        const message = getErrorMessage(err, fallbackMessage);
        const isUnauth = isUnauthorizedError(err);
        setState((prev) => ({
          ...prev,
          authenticated: isUnauth ? false : prev.authenticated,
          error: message,
        }));
        return undefined;
      }
    },
    [],
  );

  const createSession = useCallback(async () => {
    const res = await runAction(() => orpc.session.create({}), "创建新对话失败");
    if (!res) return;
    activeSessionIdRef.current = res.sessionId;
    const snapshot = await runAction(
      () => orpc.chat.getSnapshot({ sessionId: res.sessionId }),
      "加载新对话失败",
    );
    if (snapshot) {
      setState((prev) => ({
        ...applySnapshotToState(prev, snapshot),
        sessions: upsertSession(prev.sessions, res.session),
      }));
    }
  }, [runAction]);

  const selectSession = useCallback(
    async (sessionId: string) => {
      if (sessionId === activeSessionIdRef.current) return;
      const snapshot = await runAction(() => orpc.session.select({ sessionId }), "切换对话失败");
      if (!snapshot) return;
      syncCursorFromSnapshot(snapshot);
      activeSessionIdRef.current = snapshot.sessionId;
      setState((prev) => ({
        ...applySnapshotToState(prev, snapshot),
        sessions: prev.sessions.map((s) =>
          s.sessionId === snapshot.sessionId ? { ...s, unread: false } : s,
        ),
      }));
    },
    [runAction, syncCursorFromSnapshot],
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
    [runAction, loadSnapshotAndModels],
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
    [runAction],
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
    [runAction],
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
    [runAction],
  );

  const stop = useCallback(async () => {
    await runAction(
      () => orpc.chat.stop({ sessionId: activeSessionIdRef.current || undefined }),
      "停止失败",
    );
  }, [runAction]);

  const reset = useCallback(async () => {
    await createSession();
  }, [createSession]);

  const selectModel = useCallback(
    async (provider: typeof DEFAULT_PROVIDER_ID, modelId: string) => {
      await runAction(
        () =>
          orpc.model.select({
            sessionId: activeSessionIdRef.current || undefined,
            provider,
            modelId,
          }),
        "切换模型失败",
      );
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
    [runAction],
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
    [runAction],
  );

  const uploadFile = useCallback(async (file: File): Promise<AttachmentRef> => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/upload", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `Upload failed (${res.status})`);
    }
    return (await res.json()) as AttachmentRef;
  }, []);

  return {
    state,
    login,
    logout,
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
