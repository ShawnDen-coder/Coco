import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from "react";
import type { CocoEvent, CocoSnapshot, UiActionStateDto } from "@/lib/orpc";
import { type CocoState, reduceCocoEvent } from "./coco-state";

function indexUiActionStates(items: UiActionStateDto[]): Record<string, UiActionStateDto> {
  const map: Record<string, UiActionStateDto> = {};
  for (const item of items) {
    map[item.actionId] = item;
  }
  return map;
}

function applySnapshotToState(prev: CocoState, snapshot: CocoSnapshot): CocoState {
  return {
    ...prev,
    startup: "ready",
    sessionId: snapshot.sessionId,
    sessionTitle: snapshot.title,
    status: snapshot.status,
    messages: snapshot.messages,
    pinnedHistoryId: snapshot.pinnedHistoryId ?? null,
    forkedFrom: snapshot.forkedFrom ?? null,
    activeTurnId: snapshot.activeTurnId ?? "",
    activeTurnStartedAt:
      snapshot.activeTurnId && snapshot.activeTurnId === prev.activeTurnId
        ? prev.activeTurnStartedAt
        : (snapshot.startingSince ?? null),
    activeTurnText: snapshot.activeTurnText,
    activeTurnThinking: snapshot.activeTurnThinking,
    activeTools: snapshot.activeTools,
    pendingApprovals: snapshot.pendingApprovals,
    queuedMessages: snapshot.queuedMessages ?? [],
    startingSince: snapshot.startingSince ?? null,
    lastTurnFailure: snapshot.lastTurnFailure ?? null,
    lastTurnAttention: snapshot.lastTurnAttention ?? null,
    activeModel: snapshot.activeModel,
    serverEpoch: snapshot.serverEpoch ?? prev.serverEpoch,
    error: null,
  };
}

interface SnapshotLoad {
  events: CocoEvent[];
  overflow: boolean;
}
const MAX_BUFFERED_EVENTS = 4000;

// Continue rendering live deltas while RPCs are pending. When the snapshot
// replaces that state, replay only the suffix not already in the snapshot.
export function useSessionSnapshot(setState: Dispatch<SetStateAction<CocoState>>) {
  const pending = useRef<SnapshotLoad | null>(null);
  const lastSeqRef = useRef(0);
  const serverEpoch = useRef<number | null>(null);
  const activeSessionIdRef = useRef("");
  const [streamGeneration, setStreamGeneration] = useState(0);
  const cancelSnapshot = useCallback((load: SnapshotLoad) => {
    if (pending.current === load) pending.current = null;
  }, []);
  const beginSnapshot = useCallback(() => {
    const load: SnapshotLoad = { events: [], overflow: false };
    pending.current = load;
    return load;
  }, []);
  const acceptEvent = useCallback((event: CocoEvent) => {
    if (event.seq <= lastSeqRef.current) return false;
    lastSeqRef.current = event.seq;
    const load = pending.current;
    if (event.type === "session_reset") {
      pending.current = null;
      activeSessionIdRef.current = event.sessionId;
    } else if (load) {
      if (load.events.length < MAX_BUFFERED_EVENTS) load.events.push(event);
      else load.overflow = true;
    }
    return true;
  }, []);
  const commitSnapshot = useCallback(
    (
      load: SnapshotLoad,
      snapshot: CocoSnapshot,
      uiStates: UiActionStateDto[],
      update: (state: CocoState) => CocoState,
    ) => {
      if (load !== pending.current) return;
      pending.current = null;
      const epoch = snapshot.serverEpoch ?? 0;
      const changed = serverEpoch.current !== null && serverEpoch.current !== epoch;
      serverEpoch.current = epoch;
      activeSessionIdRef.current = snapshot.sessionId;
      // On overflow let the runtime replay from the exact snapshot cursor.
      const reconnect = changed || load.overflow;
      const suffix = reconnect ? [] : load.events.filter((e) => e.seq > snapshot.lastSeq);
      lastSeqRef.current = suffix.at(-1)?.seq ?? snapshot.lastSeq;
      if (reconnect) setStreamGeneration((n) => n + 1);
      setState((prev) => {
        const state = update({
          ...applySnapshotToState(prev, snapshot),
          uiActionStates: indexUiActionStates(uiStates),
        });
        return suffix.reduce(reduceCocoEvent, state);
      });
    },
    [setState],
  );
  return {
    activeSessionIdRef,
    lastSeqRef,
    streamGeneration,
    beginSnapshot,
    cancelSnapshot,
    commitSnapshot,
    acceptEvent,
  };
}
