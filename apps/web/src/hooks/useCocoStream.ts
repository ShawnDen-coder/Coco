import { type MutableRefObject, useEffect } from "react";
import { SSE_INITIAL_RETRY_MS, SSE_MAX_RETRY_MS } from "@/lib/constants";
import { isUnauthorizedError } from "@/lib/errors";
import { type CocoEvent, orpc } from "@/lib/orpc";

const VISIBILITY_RESYNC_COOLDOWN_MS = 2_000;

/**
 * Manages the multiplexed SSE stream with exponential-backoff reconnect,
 * unauthorized detection, debounced visibility resync, and clean stream restarts
 * when `serverEpoch` changes.
 */
export function useCocoStream(options: {
  authenticated: boolean;
  streamGeneration: number;
  lastSeqRef: MutableRefObject<number>;
  activeSessionIdRef: MutableRefObject<string>;
  streamAbortRef: MutableRefObject<AbortController | null>;
  applyEvent: (event: CocoEvent) => void;
  loadSnapshotAndModels: (targetSessionId?: string) => Promise<void>;
  onConnectionChange: (connected: boolean) => void;
  onUnauthorized?: () => void;
}) {
  const {
    authenticated,
    streamGeneration,
    lastSeqRef,
    activeSessionIdRef,
    streamAbortRef,
    applyEvent,
    loadSnapshotAndModels,
    onConnectionChange,
    onUnauthorized,
  } = options;

  useEffect(() => {
    if (!authenticated) return;
    // Reference streamGeneration so Biome recognizes the intentional reconnect trigger on epoch change.
    void streamGeneration;

    let cancelled = false;
    let attempt = 0;
    let isConnected = false;
    let lastVisibilitySyncAt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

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
          isConnected = true;
          onConnectionChange(true);

          for await (const event of iterator) {
            if (cancelled) break;
            applyEvent(event);
          }
        } catch (err) {
          if (cancelled || controller.signal.aborted) break;
          if (isUnauthorizedError(err)) {
            onConnectionChange(false);
            onUnauthorized?.();
            break;
          }
        }

        if (cancelled) break;
        isConnected = false;
        onConnectionChange(false);
        attempt += 1;
        const delay = Math.min(SSE_INITIAL_RETRY_MS * 2 ** (attempt - 1), SSE_MAX_RETRY_MS);
        await new Promise<void>((resolve) => {
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            resolve();
          }, delay);
        });
        if (!cancelled) {
          try {
            await loadSnapshotAndModels();
          } catch (err) {
            if (isUnauthorizedError(err)) {
              onUnauthorized?.();
              break;
            }
            // Keep retrying
          }
        }
      }
    };

    void connect();

    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const nowMs = Date.now();
      if (isConnected && nowMs - lastVisibilitySyncAt < VISIBILITY_RESYNC_COOLDOWN_MS) {
        return;
      }
      lastVisibilitySyncAt = nowMs;
      void loadSnapshotAndModels().catch((err) => {
        if (isUnauthorizedError(err)) onUnauthorized?.();
      });
      const sid = activeSessionIdRef.current;
      if (sid) {
        void orpc.session.markRead({ sessionId: sid }).catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      streamAbortRef.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    authenticated,
    streamGeneration,
    lastSeqRef,
    activeSessionIdRef,
    streamAbortRef,
    applyEvent,
    loadSnapshotAndModels,
    onConnectionChange,
    onUnauthorized,
  ]);
}
