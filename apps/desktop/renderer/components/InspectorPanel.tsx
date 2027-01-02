import {
  Archive,
  ArchiveRestore,
  Cpu,
  Info,
  MessageSquare,
  Pin,
  PinOff,
  ShieldAlert,
  SquarePaddingRight,
  Wrench,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Badge } from "@/components/ui/badge";
import { WindowControls } from "@/components/WindowControls";
import type { CocoState } from "@/hooks/useCoco";
import { formatRelativeTime } from "@/lib/presentation";
import { cn } from "@/lib/utils";
import {
  getAllInspectorTabs,
  getInspectorTabRegistryVersion,
  subscribeInspectorTabRegistry,
} from "@/plugins/inspector-registry";

const DEFAULT_WIDTH = 368;
const OVERVIEW_ONLY_WIDTH = 288;
const MIN_WIDTH = 280;
const MAX_WIDTH_CAP = 1200;
const WIDTH_STORAGE_KEY = "coco:inspector:width";

function getMaxWidth(): number {
  if (typeof window === "undefined") return MAX_WIDTH_CAP;
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH_CAP, Math.round(window.innerWidth * 0.7)));
}

function clampWidth(width: number): number {
  return Math.round(Math.max(MIN_WIDTH, Math.min(getMaxWidth(), width)));
}

function readWidth(): number {
  try {
    const raw = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(raw) && raw > 0) {
      return clampWidth(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_WIDTH;
}

function saveWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  } catch {
    // ignore storage errors
  }
}

export function InspectorPanel({
  open,
  onClose,
  state,
  onPinSession,
  onArchiveSession,
  onSendPrompt,
  onSelectView,
}: {
  open: boolean;
  onClose: () => void;
  state: CocoState;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  onSendPrompt?: (text: string) => void;
  onSelectView?: (view: string) => void;
}) {
  const registryVersion = useSyncExternalStore(
    subscribeInspectorTabRegistry,
    getInspectorTabRegistryVersion,
    getInspectorTabRegistryVersion,
  );
  const pluginTabs = useMemo(() => {
    void registryVersion;
    return getAllInspectorTabs();
  }, [registryVersion]);

  const [activeTabId, setActiveTabId] = useState<string>("overview");
  const [panelWidth, setPanelWidth] = useState<number>(readWidth);
  const [maxWidth, setMaxWidth] = useState<number>(getMaxWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const widthRef = useRef(panelWidth);
  widthRef.current = panelWidth;

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    const onResize = () => {
      const nextMax = getMaxWidth();
      setMaxWidth(nextMax);
      setPanelWidth((prev) => Math.min(prev, nextMax));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Keep selected tab valid when plugins hot-reload or deactivate.
  const activePluginTab = pluginTabs.find((t) => t.id === activeTabId) ?? null;
  const resolvedTabId = activePluginTab ? activePluginTab.id : "overview";

  const hasPluginTabs = pluginTabs.length > 0;
  const targetWidth = hasPluginTabs
    ? Math.min(dragWidth ?? panelWidth, maxWidth)
    : OVERVIEW_ONLY_WIDTH;

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !hasPluginTabs) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = widthRef.current;
    let lastWidth = startWidth;
    setDragWidth(startWidth);

    const onMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      lastWidth = clampWidth(startWidth + delta);
      setDragWidth(lastWidth);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragCleanupRef.current = null;
    };
    const onUp = () => {
      cleanup();
      setDragWidth(null);
      setPanelWidth(lastWidth);
      saveWidth(lastWidth);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    dragCleanupRef.current = cleanup;
  };

  const handleResizeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!hasPluginTabs) return;
    const step = e.shiftKey ? 32 : 16;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const next = clampWidth(panelWidth + step);
      setPanelWidth(next);
      saveWidth(next);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = clampWidth(panelWidth - step);
      setPanelWidth(next);
      saveWidth(next);
    } else if (e.key === "Home") {
      e.preventDefault();
      setPanelWidth(MIN_WIDTH);
      saveWidth(MIN_WIDTH);
    } else if (e.key === "End") {
      e.preventDefault();
      const nextMax = getMaxWidth();
      setPanelWidth(nextMax);
      saveWidth(nextMax);
    }
  };

  const activeSession = state.sessions.find((s) => s.sessionId === state.sessionId);
  const completedToolCount = state.messages.reduce(
    (sum, msg) => sum + (msg.toolCalls?.length ?? 0),
    0,
  );
  const totalTools = completedToolCount + state.activeTools.length;

  return (
    <div
      style={{ width: open ? targetWidth : 0 }}
      aria-hidden={!open}
      inert={!open || undefined}
      className={cn(
        "relative hidden h-full shrink-0 overflow-hidden lg:block",
        dragWidth === null && "transition-[width] duration-200 ease-out",
      )}
    >
      {open && hasPluginTabs && (
        // biome-ignore lint/a11y/useSemanticElements: vertical splitter resize handle
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="调整右侧面板宽度"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={targetWidth}
          title="拖拽调整宽度（双击重置）"
          onPointerDown={handleResizePointerDown}
          onDoubleClick={() => {
            setPanelWidth(DEFAULT_WIDTH);
            saveWidth(DEFAULT_WIDTH);
          }}
          onKeyDown={handleResizeKeyDown}
          className={cn(
            "coco-no-drag absolute -left-[1px] top-0 z-20 h-full w-[6px] cursor-col-resize outline-none",
            "after:absolute after:inset-y-0 after:left-[2px] after:w-[2px] after:transition-colors",
            dragWidth !== null
              ? "after:bg-ring"
              : "hover:after:bg-ring/55 focus-visible:after:bg-ring",
          )}
        />
      )}

      <aside
        style={{ width: targetWidth }}
        className={cn(
          "coco-glass-inspector flex h-full flex-col overflow-hidden border-l border-border text-subheadline transition-opacity duration-200 ease-out",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div
          className={cn(
            "coco-drag-region flex h-10 shrink-0 items-center justify-between gap-1.5 pr-3",
            hasPluginTabs ? "border-b border-border/60 pl-2" : "pl-3.5",
          )}
        >
          {hasPluginTabs ? (
            <div
              role="tablist"
              aria-label="右侧面板标签"
              className="coco-no-drag flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {pluginTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = resolvedTabId === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTabId(tab.id)}
                    className={cn(
                      "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-footnote leading-none whitespace-nowrap transition-colors cursor-pointer",
                      isActive
                        ? "bg-muted/85 font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                    )}
                  >
                    {Icon && <Icon className="h-3 w-3 shrink-0 opacity-70" size={12} />}
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                role="tab"
                aria-selected={resolvedTabId === "overview"}
                onClick={() => setActiveTabId("overview")}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-footnote leading-none whitespace-nowrap transition-colors cursor-pointer",
                  resolvedTabId === "overview"
                    ? "bg-muted/85 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                )}
              >
                <Info className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                <span>详情</span>
              </button>
            </div>
          ) : (
            <span className="truncate text-subheadline font-medium text-foreground/85">
              会话详情
            </span>
          )}

          <div className="coco-no-drag flex h-full shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onClose}
              title="收起面板"
              aria-label="收起右侧面板"
              aria-pressed={true}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground cursor-pointer"
            >
              <SquarePaddingRight className="h-[15px] w-[15px]" />
            </button>
            <WindowControls withDivider />
          </div>
        </div>

        {activePluginTab ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            {activePluginTab.render({
              sessionId: state.sessionId,
              onSendPrompt: (text) => onSendPrompt?.(text),
              onSelectView,
            })}
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3.5 pb-4 pt-3">
            {/* Session facts in one quiet lifted card with inset hairlines */}
            <section className="space-y-1.5">
              <div className="px-1 text-caption font-medium text-muted-foreground">概览</div>
              <div className="coco-surface-card rounded-xl text-footnote">
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="text-muted-foreground">状态</span>
                  <Badge
                    tone={
                      state.status === "waiting_approval"
                        ? "warning"
                        : state.status === "running"
                          ? "info"
                          : "neutral"
                    }
                  >
                    {state.status === "waiting_approval"
                      ? "待审批"
                      : state.status === "running"
                        ? "运行中"
                        : "空闲"}
                  </Badge>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <MessageSquare className="h-3.5 w-3.5" />
                    消息
                  </span>
                  <span className="tabular-nums text-foreground">{state.messages.length}</span>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Wrench className="h-3.5 w-3.5" />
                    工具
                  </span>
                  <span className="tabular-nums text-foreground">{totalTools}</span>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Cpu className="h-3.5 w-3.5" />
                    模型
                  </span>
                  <span className="max-w-[140px] truncate text-foreground">
                    {state.activeModel?.modelId ?? "未选择"}
                  </span>
                </div>
                {activeSession && (
                  <>
                    <div className="mx-3 border-t border-border/60" />
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <span className="text-muted-foreground">更新</span>
                      <span className="tabular-nums text-foreground">
                        {formatRelativeTime(activeSession.updatedAt)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Pending approvals */}
            {state.pendingApprovals.length > 0 && (
              <section className="space-y-1.5">
                <div className="flex items-center gap-1.5 px-1 text-caption font-medium text-amber-500">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  待审批 ({state.pendingApprovals.length})
                </div>
                <div className="coco-surface-card rounded-xl border-amber-500/30 bg-amber-500/10">
                  {state.pendingApprovals.map((ap, idx) => (
                    <div key={ap.approvalId}>
                      {idx > 0 && <div className="mx-3 border-t border-amber-500/20" />}
                      <div className="p-3">
                        <div className="font-mono text-footnote font-medium text-foreground">
                          {ap.toolName}
                        </div>
                        <div
                          data-text-selectable
                          className="mt-1 line-clamp-2 font-mono text-caption text-muted-foreground"
                        >
                          {ap.preview}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Quick actions */}
            {activeSession && (
              <section className="space-y-1.5">
                <div className="px-1 text-caption font-medium text-muted-foreground">操作</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void onPinSession(activeSession.sessionId, !activeSession.pinned)
                    }
                    className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-footnote text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
                  >
                    {activeSession.pinned ? (
                      <PinOff className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Pin className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {activeSession.pinned ? "取消置顶" : "置顶"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onArchiveSession(activeSession.sessionId, !activeSession.archived)
                    }
                    className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-footnote text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
                  >
                    {activeSession.archived ? (
                      <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {activeSession.archived ? "恢复" : "归档"}
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
