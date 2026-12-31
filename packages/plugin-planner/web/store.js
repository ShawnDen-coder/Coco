import { OP_RESET_OVERLAYS, OP_SET_OVERLAY, OP_SNAPSHOT } from "../contract.js";
import { buildSeedItems, mergeWithOverlays } from "./mock-data.js";

const STORAGE_KEY = "coco.planner.overlays.v1";

const listeners = new Set();
let memoryOverlays = loadOverlaysFromStorage();
let memoryItems = buildSeedItems(new Date());
let memorySyncedAt = new Date().toISOString();

function loadOverlaysFromStorage() {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveOverlaysToStorage(next) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function emitChange() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function getPlannerSnapshot() {
  return {
    items: mergeWithOverlays(memoryItems, memoryOverlays),
    overlays: memoryOverlays,
    syncedAt: memorySyncedAt,
  };
}

export function patchPlannerOverlay(uri, patch, invokeOperation) {
  const prev = memoryOverlays[uri] ?? { uri };
  const nextEntry = {
    ...prev,
    ...patch,
    uri,
    updatedAt: new Date().toISOString(),
  };
  memoryOverlays = { ...memoryOverlays, [uri]: nextEntry };
  saveOverlaysToStorage(memoryOverlays);
  emitChange();

  if (typeof invokeOperation === "function") {
    Promise.resolve(invokeOperation(OP_SET_OVERLAY, { uri, patch })).catch(() => {
      // Phase 1 keeps localStorage as the source of truth if runtime op is unavailable
    });
  }
  return nextEntry;
}

export function resetPlannerOverlays(invokeOperation) {
  memoryOverlays = {};
  saveOverlaysToStorage(memoryOverlays);
  emitChange();
  if (typeof invokeOperation === "function") {
    Promise.resolve(invokeOperation(OP_RESET_OVERLAYS, {})).catch(() => {});
  }
}

export async function refreshPlannerSnapshot(invokeOperation) {
  if (typeof invokeOperation === "function") {
    try {
      const res = await invokeOperation(OP_SNAPSHOT, {});
      if (res?.outcome === "confirmed" && Array.isArray(res.data?.items)) {
        memoryItems = res.data.items;
        memorySyncedAt = res.data.syncedAt || new Date().toISOString();
        emitChange();
        return getPlannerSnapshot();
      }
    } catch {
      // Fallback to local seed items
    }
  }
  memoryItems = buildSeedItems(new Date());
  memorySyncedAt = new Date().toISOString();
  emitChange();
  return getPlannerSnapshot();
}

/**
 * Shared reactive React hook used by BOTH the sidebar Workbench and inline OpenUI cards.
 * Updating a status or focus slot in a chat card immediately updates the Workbench!
 */
export function usePlannerStore(React, invokeOperation) {
  const [snap, setSnap] = React.useState(() => getPlannerSnapshot());

  React.useEffect(() => {
    const onChange = () => setSnap(getPlannerSnapshot());
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const updateOverlay = React.useCallback(
    (uri, patch) => patchPlannerOverlay(uri, patch, invokeOperation),
    [invokeOperation],
  );

  const resetOverlays = React.useCallback(
    () => resetPlannerOverlays(invokeOperation),
    [invokeOperation],
  );

  const refresh = React.useCallback(
    () => refreshPlannerSnapshot(invokeOperation),
    [invokeOperation],
  );

  return {
    items: snap.items,
    overlays: snap.overlays,
    syncedAt: snap.syncedAt,
    updateOverlay,
    resetOverlays,
    refresh,
  };
}
