import { type MutableRefObject, useEffect } from "react";
import { STREAM_INITIAL_RETRY_MS, STREAM_MAX_RETRY_MS } from "@/lib/constants";
import { type CocoEvent, orpc } from "@/lib/orpc";

const VISIBILITY_RESYNC_COOLDOWN_MS = 2_000;

/**
 * Manages the multiplexed runtime stream with exponential-backoff reconnect,
 * debounced visibility resync, and clean stream restarts
 * when `serverEpoch` changes.
 */
export function useCocoStream(options: {
  enabled: boolean;
  streamGeneration: number;
  lastSeqRef: MutableRefObject<number>;
  activeSessionIdRef: MutableRefObject<string>;
  streamAbortRef: MutableRefObject<AbortController | null>;
  applyEvent: (event: CocoEvent) => void;
  loadSnapshotAndModels: (targetSessionId?: string) => Promise<void>;
  onConnectionChange: (connected: boolean) => void;
}) {
  const {
    enabled,
    streamGeneration,
    lastSeqRef,
    activeSessionIdRef,
    streamAbortRef,
    applyEvent,
    loadSnapshotAndModels,
    onConnectionChange,
  } = options;

  useEffect(() => {
    if (!enabled) return;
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
        } catch {
          if (cancelled || controller.signal.aborted) break;
        }

        if (cancelled) break;
        isConnected = false;
        onConnectionChange(false);
        attempt += 1;
        const delay = Math.min(STREAM_INITIAL_RETRY_MS * 2 ** (attempt - 1), STREAM_MAX_RETRY_MS);
        await new Promise<void>((resolve) => {
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            resolve();
          }, delay);
        });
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
      if (document.visibilityState !== "visible") return;
      const nowMs = Date.now();
      if (isConnected && nowMs - lastVisibilitySyncAt < VISIBILITY_RESYNC_COOLDOWN_MS) {
        return;
      }
      lastVisibilitySyncAt = nowMs;
      void loadSnapshotAndModels().catch(() => {});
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
    enabled,
    streamGeneration,
    lastSeqRef,
    activeSessionIdRef,
    streamAbortRef,
    applyEvent,
    loadSnapshotAndModels,
    onConnectionChange,
  ]);
}
