import {
  OP_RESET_OVERLAYS,
  OP_SET_OVERLAY,
  OP_SNAPSHOT,
  type OverlayPatch,
  type Overlays,
  type PlannerUri,
} from "../contract.js";
import { buildSeedItems, mergeWithOverlays } from "./mock-data.js";
import type { Host, ReactApi } from "./types.js";

const STORAGE_KEY = "coco.planner.overlays.v1";

const listeners = new Set<() => void>();
let memoryOverlays: Overlays = {};
let memoryItems = buildSeedItems(new Date());
let memorySyncedAt = "";
let error = "";
type Invoke = Host["invokeOperation"];
let pending = Promise.resolve();
function enqueue<T>(action: () => Promise<T>) {
  const result = pending.then(action);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
function requireInvoke(invoke?: Invoke) {
  if (!invoke) throw Error("日程服务不可用，请重新打开日程。");
  return invoke;
}
async function readSnapshot(invoke: Invoke) {
  const result = await invoke(OP_SNAPSHOT, {});
  if (result.outcome !== "confirmed" || !result.data) throw Error("无法读取日程，请刷新。");
  memoryOverlays = result.data.overlays;
  memoryItems = result.data.items;
  memorySyncedAt = result.data.syncedAt;
  error = "";
  emitChange();
  return getPlannerSnapshot();
}

function loadOverlaysFromStorage(): Overlays {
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

async function importLegacy(invoke: Invoke) {
  const entries = Object.values(loadOverlaysFromStorage());
  if (!entries.length) return;
  for (const { uri, updatedAt: _, ...patch } of entries) {
    const res = await invoke(OP_SET_OVERLAY, { uri, patch, legacy: true });
    if (res.outcome !== "confirmed") throw Error("无法导入本地日程，请刷新。");
  }
  localStorage.removeItem(STORAGE_KEY);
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
    error,
  };
}

export function patchPlannerOverlay(
  uri: PlannerUri,
  patch: OverlayPatch,
  invokeOperation?: Host["invokeOperation"],
) {
  return enqueue(async () => {
    const invoke = requireInvoke(invokeOperation);
    const res = await invoke(OP_SET_OVERLAY, { uri, patch });
    if (res.outcome !== "confirmed") throw Error("未保存日程修改，请刷新后重试。");
    return readSnapshot(invoke);
  });
}
export function resetPlannerOverlays(invokeOperation?: Invoke) {
  return enqueue(async () => {
    const invoke = requireInvoke(invokeOperation);
    const res = await invoke(OP_RESET_OVERLAYS, {});
    if (res.outcome !== "confirmed") throw Error("未清空日程修改，请刷新后重试。");
    return readSnapshot(invoke);
  });
}
let refreshing:
  | { invoke?: Invoke; result: Promise<ReturnType<typeof getPlannerSnapshot>> }
  | undefined;
export function refreshPlannerSnapshot(invokeOperation?: Invoke) {
  if (refreshing && refreshing.invoke === invokeOperation) return refreshing.result;
  const result = enqueue(async () => {
    const invoke = requireInvoke(invokeOperation);
    await importLegacy(invoke);
    return readSnapshot(invoke);
  }).finally(() => {
    if (refreshing?.result === result) refreshing = undefined;
  });
  refreshing = { invoke: invokeOperation, result };
  return result;
}
function reportFailure(reason: unknown) {
  error = reason instanceof Error ? reason.message : "日程同步失败，请刷新。";
  emitChange();
  return false as const;
}

// One focus listener per activated host, shared by all live cards and the workbench.
const focusSubscriptions = new Map<Invoke | undefined, { count: number; refresh: () => void }>();
function subscribeFocus(invoke: Invoke | undefined) {
  let subscription = focusSubscriptions.get(invoke);
  if (!subscription) {
    subscription = {
      count: 0,
      refresh: () => {
        void refreshPlannerSnapshot(invoke).catch(reportFailure);
      },
    };
    focusSubscriptions.set(invoke, subscription);
    window.addEventListener("focus", subscription.refresh);
  }
  const current = subscription;
  current.count++;
  return () => {
    if (--current.count === 0) {
      window.removeEventListener("focus", current.refresh);
      focusSubscriptions.delete(invoke);
    }
  };
}

export function usePlannerStore(
  React: ReactApi,
  invokeOperation?: Host["invokeOperation"],
  live = true,
  refreshOnMount = true,
) {
  const [snap, setSnap] = React.useState(() => getPlannerSnapshot());

  const refresh = React.useCallback(async () => {
    const result = await refreshPlannerSnapshot(invokeOperation).catch(reportFailure);
    setSnap(getPlannerSnapshot());
    return result;
  }, [invokeOperation]);
  React.useEffect(() => {
    if (!live) return;
    const onChange = () => setSnap(getPlannerSnapshot());
    listeners.add(onChange);
    if (refreshOnMount) void refresh();
    else onChange();
    const unsubscribe = subscribeFocus(invokeOperation);
    return () => {
      listeners.delete(onChange);
      unsubscribe();
    };
  }, [refresh, live, refreshOnMount, invokeOperation]);
  const updateOverlay = React.useCallback(
    (uri: PlannerUri, patch: OverlayPatch) =>
      patchPlannerOverlay(uri, patch, invokeOperation).catch(reportFailure),
    [invokeOperation],
  );
  const resetOverlays = React.useCallback(
    () => resetPlannerOverlays(invokeOperation).catch(reportFailure),
    [invokeOperation],
  );

  return {
    ...snap,
    updateOverlay,
    resetOverlays,
    refresh,
  };
}
