import { useCallback, useEffect, useRef, useState } from "react";
import { type CocoState, initialCocoState, reduceCocoEvent } from "@/hooks/coco-state";
import { getErrorMessage, isUnauthorizedError } from "@/lib/errors";
import {
  type AttachmentRef,
  type ClientCapabilities,
  type CocoEvent,
  orpc,
  type UiActionPayload,
} from "@/lib/orpc";

export type { CocoState } from "@/hooks/coco-state";

// Flip to "openui" once @openuidev/react-lang and openui/SKILL.md are added.
export const DEFAULT_CAPABILITIES: ClientCapabilities = { genui: "none" };

export function useCoco() {
  const [state, setState] = useState<CocoState>(initialCocoState);
  const lastSeqRef = useRef<number>(0);
  const streamAbortRef = useRef<AbortController | null>(null);

  const loadSnapshotAndModels = useCallback(async () => {
    const [snapshot, models] = await Promise.all([orpc.chat.getSnapshot(), orpc.model.list()]);
    lastSeqRef.current = snapshot.lastSeq;
    setState((prev) => ({
      ...prev,
      authChecked: true,
      authenticated: true,
      sessionId: snapshot.sessionId,
      status: snapshot.status,
      messages: snapshot.messages,
      activeTurnId: snapshot.activeTurnId ?? "",
      activeTurnText: snapshot.activeTurnText,
      activeTurnThinking: snapshot.activeTurnThinking,
      activeTools: snapshot.activeTools,
      pendingApprovals: snapshot.pendingApprovals,
      activeModel: snapshot.activeModel,
      models,
      error: null,
    }));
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

      setState((prev) => reduceCocoEvent(prev, event));
    },
    [loadSnapshotAndModels],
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

  // SSE stream with automatic reconnect + visibilitychange resync
  useEffect(() => {
    if (!state.authenticated) return;

    let cancelled = false;
    let attempt = 0;

    const connect = async () => {
      while (!cancelled) {
        const controller = new AbortController();
        streamAbortRef.current = controller;
        try {
          const iterator = await orpc.chat.subscribe(
            { afterSeq: lastSeqRef.current },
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
        const delay = Math.min(1000 * 2 ** (attempt - 1), 10_000);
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
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      streamAbortRef.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [state.authenticated, applyEvent, loadSnapshotAndModels]);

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

  const send = useCallback(
    async (
      text: string,
      options?: { mode?: "auto" | "steer" | "follow_up"; attachments?: AttachmentRef[] },
    ) => {
      await runAction(
        () =>
          orpc.chat.send({
            text,
            attachments: options?.attachments,
            mode: options?.mode ?? "auto",
            capabilities: DEFAULT_CAPABILITIES,
            clientRequestId: crypto.randomUUID(),
          }),
        "发送消息失败",
      );
    },
    [runAction],
  );

  const stop = useCallback(async () => {
    await runAction(() => orpc.chat.stop(), "停止失败");
  }, [runAction]);

  const reset = useCallback(async () => {
    const res = await runAction(() => orpc.chat.reset(), "重置会话失败");
    if (res) {
      await runAction(() => loadSnapshotAndModels(), "刷新会话失败");
    }
  }, [runAction, loadSnapshotAndModels]);

  const selectModel = useCallback(
    async (provider: "deepseek", modelId: string) => {
      await runAction(() => orpc.model.select({ provider, modelId }), "切换模型失败");
    },
    [runAction],
  );

  const resolveApproval = useCallback(
    async (approvalId: string, decision: "approve" | "deny") => {
      await runAction(
        () =>
          orpc.action.submit({
            kind: "approval",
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
    send,
    stop,
    reset,
    selectModel,
    resolveApproval,
    submitUiAction,
    uploadFile,
    refresh: loadSnapshotAndModels,
  };
}
