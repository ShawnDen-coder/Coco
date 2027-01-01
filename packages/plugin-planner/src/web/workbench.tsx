import { getLayerMeta, PLANNER_LAYERS, type Status } from "../contract.js";
import { createPlannerIcons } from "./icons.js";
import {
  addDays,
  buildDateRange,
  buildMiniMonthMatrix,
  computeCrossDayLabel,
  computeFreeSlots,
  computeUpNext,
  dateKeyOf,
  type FreeSlot,
  formatDateKey,
  formatMonthTitle,
  formatShortDay,
  getBoardItemsForDate,
  getTimelineBlocksForDate,
  getWeekdayLabel,
  getWeekStart,
  isOverdue,
  itemCoversDate,
  itemOverlapsRange,
  type PlannerItem,
  parseDateKey,
  timePartOf,
} from "./mock-data.js";
import { usePlannerStore } from "./store.js";
import type { Host, ReactApi } from "./types.js";

const STATUS_COLUMNS = [
  { id: "todo", label: "待开始", dot: "#94a3b8" },
  { id: "doing", label: "进行中", dot: "#3b82f6" },
  { id: "done", label: "已完成", dot: "#10b981" },
] as const;

const PRIORITY_LABEL = {
  urgent: "紧急",
  high: "高优",
  medium: "常规",
  low: "低优",
};

function initialsOf(name?: string) {
  if (!name) return "?";
  const s = String(name).trim();
  return s.length <= 1 ? s : s.slice(-1);
}

function isWeekend(dateKey: string) {
  const day = parseDateKey(dateKey).getDay();
  return day === 0 || day === 6;
}

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

function buildAskPrompt(item: PlannerItem | null, todayKey: string) {
  if (!item) {
    return `请帮我查看 ${todayKey} 的日程安排、空闲时段和今日看板任务，并给出优先执行顺序建议。`;
  }
  const timeInfo =
    item.timeMode === "deadline"
      ? `截止 ${item.dueAt?.replace("T", " ").slice(0, 16) ?? ""}`
      : `${item.startAt?.replace("T", " ").slice(0, 16) ?? ""} ~ ${item.endAt?.replace("T", " ").slice(0, 16) ?? ""}`;
  return `请围绕这项日程/任务给我建议（不修改远端数据）：「${item.title}」（来源：${getLayerMeta(item.layerId).label}，${timeInfo}，当前本地状态：${item.effectiveStatus}）。`;
}

export function createPlannerWorkbench(React: ReactApi, host: Partial<Host> = {}) {
  const icons = createPlannerIcons(React);
  const invokeOperation = host.invokeOperation;

  function triggerAskCoco(promptText: string) {
    if (typeof host.onAskCoco === "function") {
      host.onAskCoco(promptText);
      return;
    }
    if (typeof host.copyText === "function") {
      host.copyText(promptText).catch(() => {});
    }
  }

  function usePlannerView(
    props: {
      initialView?: string;
      initialSpan?: string;
      initialDate?: string;
      compact?: boolean;
    } = {},
  ) {
    const todayKey = React.useMemo(() => formatDateKey(new Date()), []);
    const store = usePlannerStore(React, invokeOperation);

    const [viewMode, setViewMode] = React.useState(props.initialView || "calendar");
    const [calendarSpan, setCalendarSpan] = React.useState(props.initialSpan || "week");
    const [anchorDate, setAnchorDate] = React.useState(props.initialDate || todayKey);
    const [railOpen, setRailOpen] = React.useState(!props.compact);
    const [visibleLayers, setVisibleLayers] = React.useState(() => {
      const init: Record<string, boolean> = {};
      for (const l of PLANNER_LAYERS) init[l.id] = true;
      return init;
    });
    const [selectedUri, setSelectedUri] = React.useState<string | null>(null);
    const [dragUri, setDragUri] = React.useState<string | null>(null);
    const [dragOverCol, setDragOverCol] = React.useState<string | null>(null);
    const [toastMsg, setToastMsg] = React.useState("");

    const flash = React.useCallback((msg: string) => {
      setToastMsg(msg);
      setTimeout(() => {
        setToastMsg((prev) => (prev === msg ? "" : prev));
      }, 2200);
    }, []);

    const filteredItems = React.useMemo(
      () => store.items.filter((item) => visibleLayers[item.layerId] !== false),
      [store.items, visibleLayers],
    );

    const layerCounts = React.useMemo(() => {
      const counts: Record<string, number> = {};
      for (const l of PLANNER_LAYERS) counts[l.id] = 0;
      for (const item of store.items) {
        counts[item.layerId] = (counts[item.layerId] || 0) + 1;
      }
      return counts;
    }, [store.items]);

    const upNextItems = React.useMemo(
      () => computeUpNext(filteredItems, todayKey, 4),
      [filteredItems, todayKey],
    );

    const selectedItem = React.useMemo(
      () => (selectedUri ? (store.items.find((i) => i.uri === selectedUri) ?? null) : null),
      [selectedUri, store.items],
    );

    const boardItems = React.useMemo(
      () => getBoardItemsForDate(filteredItems, anchorDate),
      [filteredItems, anchorDate],
    );

    const timelineBlocks = React.useMemo(
      () => getTimelineBlocksForDate(filteredItems, anchorDate),
      [filteredItems, anchorDate],
    );

    const freeSlots = React.useMemo(
      () => computeFreeSlots(timelineBlocks, { minDurationMin: 30 }),
      [timelineBlocks],
    );

    const miniMonth = React.useMemo(() => buildMiniMonthMatrix(anchorDate), [anchorDate]);

    const calendarDays = React.useMemo(() => {
      if (calendarSpan === "month") {
        return buildMiniMonthMatrix(anchorDate)
          .flat()
          .map((c) => c.dateKey);
      }
      const start = getWeekStart(anchorDate);
      return buildDateRange(start, calendarSpan === "biweek" ? 14 : 7);
    }, [anchorDate, calendarSpan]);

    const navigate = (dir: number) => {
      if (viewMode === "board") {
        setAnchorDate(addDays(anchorDate, dir));
        return;
      }
      const step = calendarSpan === "month" ? 28 : calendarSpan === "biweek" ? 14 : 7;
      setAnchorDate(addDays(anchorDate, dir * step));
    };

    const toggleLayer = (layerId: string) => {
      setVisibleLayers((prev) => ({ ...prev, [layerId]: !prev[layerId] }));
    };

    const setStatus = async (item: PlannerItem, status: Status) => {
      if (!(await store.updateOverlay(item.uri, { localStatus: status }))) return;
      const label = STATUS_COLUMNS.find((c) => c.id === status)?.label ?? status;
      flash(`已本地移至「${label}」`);
    };

    const togglePin = async (item: PlannerItem) => {
      const next = !item.pinned;
      if (!(await store.updateOverlay(item.uri, { pinned: next }))) return;
      flash(next ? "已固定到今日看板" : "已取消固定");
    };

    const assignSlot = async (item: PlannerItem, slot: FreeSlot) => {
      if (
        !(await store.updateOverlay(item.uri, {
          plannedSlot: {
            startAt: `${anchorDate}T${slot.startTime}:00`,
            endAt: `${anchorDate}T${slot.endTime}:00`,
          },
          localStatus: item.effectiveStatus === "done" ? "done" : "doing",
        }))
      )
        return;
      flash(`已排入 ${slot.startTime}–${slot.endTime}`);
    };

    const clearSlot = async (item: PlannerItem) => {
      if (!(await store.updateOverlay(item.uri, { plannedSlot: null }))) return;
      flash("已移除专注时间块");
    };
    return {
      todayKey,
      store,
      viewMode,
      setViewMode,
      calendarSpan,
      setCalendarSpan,
      anchorDate,
      setAnchorDate,
      railOpen,
      setRailOpen,
      visibleLayers,
      selectedUri,
      setSelectedUri,
      dragUri,
      setDragUri,
      dragOverCol,
      setDragOverCol,
      toastMsg,
      filteredItems,
      layerCounts,
      upNextItems,
      selectedItem,
      boardItems,
      timelineBlocks,
      freeSlots,
      miniMonth,
      calendarDays,
      navigate,
      toggleLayer,
      setStatus,
      togglePin,
      assignSlot,
      clearSlot,
    };
  }
  type PlannerView = ReturnType<typeof usePlannerView>;
  function renderEventChip(view: PlannerView, item: PlannerItem, dateKey: string, compact = false) {
    const { selectedUri, setSelectedUri } = view;
    const meta = getLayerMeta(item.layerId);
    const isMeeting = item.kind === "meeting";
    const isDone = item.effectiveStatus === "done";
    const isSelected = selectedUri === item.uri;
    const timeLabel =
      item.timeMode === "deadline"
        ? `截止 ${timePartOf(item.dueAt) || "全天"}`
        : `${timePartOf(item.startAt) || "00:00"}–${timePartOf(item.endAt) || "23:59"}`;
    const crossLabel = computeCrossDayLabel(item, dateKey);

    if (compact) {
      return (
        <button
          key={`${item.uri}-${dateKey}`}
          type="button"
          onClick={() => setSelectedUri(item.uri)}
          title={`${item.title} · ${meta.label}`}
          className={
            "flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors " +
            (isSelected ? "bg-accent text-foreground " : "hover:bg-muted/80 ") +
            (isDone ? "opacity-45" : "")
          }
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: meta.color }}
          />
          <span
            className={
              "truncate text-caption " +
              (isDone ? "line-through text-muted-foreground" : "text-foreground")
            }
          >
            {item.title}
          </span>
        </button>
      );
    }

    return (
      <button
        key={`${item.uri}-${dateKey}`}
        type="button"
        onClick={() => setSelectedUri(item.uri)}
        className={
          "group relative flex w-full flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-all duration-150 " +
          (isSelected
            ? "border-foreground/25 bg-accent/80 shadow-xs "
            : "border-border/55 bg-card/85 hover:border-border hover:bg-card ") +
          (isDone ? "opacity-50" : "")
        }
      >
        <div className="flex items-start justify-between gap-1.5">
          <div className="flex min-w-0 items-start gap-1.5">
            <span
              className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: meta.color }}
            />
            <span
              className={
                "line-clamp-2 text-footnote font-medium leading-snug " +
                (isDone ? "line-through text-muted-foreground" : "text-foreground")
              }
            >
              {item.title}
            </span>
          </div>
          {item.isRecurring && (
            <span className="mt-0.5 shrink-0 text-muted-foreground/60" title="周期日程（只读）">
              <icons.Lock size={11} />
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-3 text-caption text-muted-foreground tabular-nums">
          <span>{timeLabel}</span>
          {crossLabel && <span className="font-mono text-muted-foreground/80">{crossLabel}</span>}
          {!crossLabel && item.code && (
            <span className="font-mono text-muted-foreground/75">{item.code}</span>
          )}
        </div>
        {typeof item.progress === "number" && (
          <div className="flex items-center gap-2 pl-3 pt-0.5">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${item.progress}%`, backgroundColor: meta.color }}
              />
            </div>
            <span className="font-mono text-caption text-muted-foreground tabular-nums">{`${item.progress}%`}</span>
          </div>
        )}
        {isMeeting && (
          <div className="flex items-center justify-between pl-3 pt-0.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-caption font-medium text-foreground/85">
              <icons.Video size={11} />
              入会
            </span>
            {Array.isArray(item.participants) && item.participants.length > 0 && (
              <span className="flex -space-x-1">
                {item.participants.slice(0, 3).map((p) => (
                  <span
                    key={p}
                    title={p}
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-background bg-muted text-caption font-medium text-muted-foreground"
                  >
                    {initialsOf(p)}
                  </span>
                ))}
              </span>
            )}
          </div>
        )}
      </button>
    );
  }

  function renderRail(view: PlannerView) {
    const {
      todayKey,
      anchorDate,
      setAnchorDate,
      railOpen,
      visibleLayers,
      setSelectedUri,
      layerCounts,
      upNextItems,
      miniMonth,
      toggleLayer,
    } = view;
    if (!railOpen) return null;
    return (
      <aside className="flex w-56 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border/50 bg-sidebar/55 px-3 py-4">
        <div>
          <div className="mb-2.5 flex items-center justify-between px-1">
            <span className="text-footnote font-semibold text-foreground tabular-nums">
              {formatMonthTitle(anchorDate)}
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setAnchorDate(addDays(anchorDate, -28))}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground"
                aria-label="上月"
              >
                <icons.ChevronLeft size={13} />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(addDays(anchorDate, 28))}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground"
                aria-label="下月"
              >
                <icons.ChevronRight size={13} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-y-0.5 text-center text-caption text-muted-foreground/75">
            {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
              <div key={d} className="py-0.5">
                {d}
              </div>
            ))}
            {miniMonth.flat().map((cell) => {
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === anchorDate;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => setAnchorDate(cell.dateKey)}
                  className={
                    "mx-auto flex h-6 w-6 items-center justify-center rounded-full text-caption tabular-nums transition-colors " +
                    (isSelected
                      ? "bg-primary font-semibold text-primary-foreground "
                      : isToday
                        ? "font-semibold text-foreground ring-1 ring-border "
                        : cell.inMonth
                          ? "text-foreground/85 hover:bg-sidebar-hover "
                          : "text-muted-foreground/35 hover:bg-sidebar-hover ")
                  }
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <div className="mb-1.5 px-1.5 text-caption font-medium text-muted-foreground">数据源</div>
          <div className="flex flex-col gap-0.5">
            {PLANNER_LAYERS.map((layer) => {
              const checked = visibleLayers[layer.id] !== false;
              return (
                <button
                  key={layer.id}
                  type="button"
                  onClick={() => toggleLayer(layer.id)}
                  className={
                    "flex items-center justify-between rounded-md px-1.5 py-1.5 text-footnote transition-colors hover:bg-sidebar-hover " +
                    (checked ? "text-foreground" : "text-muted-foreground/60")
                  }
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 rounded-full transition-opacity"
                      style={{
                        backgroundColor: layer.color,
                        opacity: checked ? 1 : 0.25,
                      }}
                    />
                    <span className={checked ? "" : "line-through"}>{layer.label}</span>
                  </span>
                  <span className="font-mono text-caption text-muted-foreground/70 tabular-nums">
                    {layerCounts[layer.id] || 0}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <div className="mb-2 px-1.5 text-caption font-medium text-muted-foreground">接下来</div>
          {upNextItems.length === 0 ? (
            <div className="px-1.5 text-footnote text-muted-foreground">暂无后续安排</div>
          ) : (
            <div className="flex flex-col gap-1">
              {upNextItems.map((item) => {
                const meta = getLayerMeta(item.layerId);
                const dKey =
                  item.timeMode === "deadline" ? dateKeyOf(item.dueAt) : dateKeyOf(item.startAt);
                const tStr =
                  item.timeMode === "deadline" ? timePartOf(item.dueAt) : timePartOf(item.startAt);
                return (
                  <button
                    key={item.uri}
                    type="button"
                    onClick={() => setSelectedUri(item.uri)}
                    className="flex flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sidebar-hover"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="truncate text-footnote font-medium text-foreground">
                        {item.title}
                      </span>
                    </div>
                    <div className="pl-3.5 text-caption text-muted-foreground tabular-nums">{`${dKey === todayKey ? "今天" : formatShortDay(dKey)} ${tStr || "全天"}`}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    );
  }

  function renderCalendarView(view: PlannerView) {
    const {
      todayKey,
      setViewMode,
      calendarSpan,
      anchorDate,
      setAnchorDate,
      filteredItems,
      calendarDays,
    } = view;
    const rangeStart = calendarDays[0] ?? anchorDate;
    const rangeEnd = calendarDays.at(-1) ?? anchorDate;
    const inRangeItems = filteredItems.filter((item) =>
      itemOverlapsRange(item, rangeStart, rangeEnd),
    );

    if (calendarSpan === "month") {
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="grid grid-cols-7 border-b border-border/50 text-center text-caption font-medium text-muted-foreground">
            {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((d) => (
              <div key={d} className="py-2">
                {d}
              </div>
            ))}
          </div>
          <div className="grid flex-1 auto-rows-fr grid-cols-7 overflow-y-auto">
            {calendarDays.map((dateKey) => {
              const isToday = dateKey === todayKey;
              const dayItems = inRangeItems.filter((item) => itemCoversDate(item, dateKey));
              return (
                <div
                  key={dateKey}
                  className={
                    "flex min-h-[112px] flex-col gap-1 border-b border-r border-border/35 p-2 " +
                    (isToday ? "bg-muted/35" : isWeekend(dateKey) ? "bg-muted/15" : "")
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAnchorDate(dateKey);
                      setViewMode("board");
                    }}
                    title="打开该日看板"
                    className={
                      "mb-1 flex h-6 w-6 items-center justify-center rounded-full text-caption font-medium tabular-nums transition-colors " +
                      (isToday
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground")
                    }
                  >
                    {dateKey.slice(8)}
                  </button>
                  {dayItems.slice(0, 3).map((item) => renderEventChip(view, item, dateKey, true))}
                  {dayItems.length > 3 && (
                    <div className="px-1.5 text-caption text-muted-foreground/75">{`+ ${dayItems.length - 3} 项`}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const rows =
      calendarSpan === "biweek"
        ? [calendarDays.slice(0, 7), calendarDays.slice(7, 14)]
        : [calendarDays];

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {rows.map((weekKeys) => (
          <div
            key={weekKeys[0]}
            className="grid min-h-[320px] flex-1 grid-cols-7 border-b border-border/45"
          >
            {weekKeys.map((dateKey) => {
              const isToday = dateKey === todayKey;
              const isAnchor = dateKey === anchorDate;
              const weekend = isWeekend(dateKey);
              const dayItems = inRangeItems
                .filter((item) => itemCoversDate(item, dateKey))
                .sort((a, b) => {
                  const ka =
                    a.timeMode === "deadline" ? `2-${a.dueAt || ""}` : `1-${a.startAt || ""}`;
                  const kb =
                    b.timeMode === "deadline" ? `2-${b.dueAt || ""}` : `1-${b.startAt || ""}`;
                  return ka.localeCompare(kb);
                });

              return (
                <div
                  key={dateKey}
                  className={
                    "flex flex-col gap-2 border-r border-border/35 px-2 py-2.5 last:border-r-0 " +
                    (isToday ? "bg-muted/25" : weekend ? "bg-muted/10" : "")
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAnchorDate(dateKey);
                      setViewMode("board");
                    }}
                    title="切换到该日看板"
                    className="mb-1 flex items-center justify-between rounded-lg px-1.5 py-1 transition-colors hover:bg-muted/70"
                  >
                    <span
                      className={
                        "text-caption font-medium " +
                        (isToday ? "text-foreground" : "text-muted-foreground")
                      }
                    >
                      {getWeekdayLabel(dateKey)}
                    </span>
                    <span
                      className={
                        "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-footnote font-semibold tabular-nums " +
                        (isToday
                          ? "bg-primary text-primary-foreground"
                          : isAnchor
                            ? "text-foreground ring-1 ring-border"
                            : "text-foreground/80")
                      }
                    >
                      {formatShortDay(dateKey)}
                    </span>
                  </button>
                  {dayItems.length === 0 ? (
                    <div className="mt-6 text-center text-caption text-muted-foreground/35">—</div>
                  ) : (
                    dayItems.map((item) => renderEventChip(view, item, dateKey, false))
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  function renderBoardView(view: PlannerView) {
    const {
      todayKey,
      store,
      anchorDate,
      selectedUri,
      setSelectedUri,
      dragUri,
      setDragUri,
      dragOverCol,
      setDragOverCol,
      boardItems,
      timelineBlocks,
      freeSlots,
      setStatus,
      togglePin,
      clearSlot,
    } = view;
    return (
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto px-5 py-4 xl:grid-cols-[290px_1fr]">
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between px-0.5">
            <h3 className="text-subheadline font-semibold text-foreground">
              {anchorDate === todayKey ? "今日时间轴" : `${formatShortDay(anchorDate)} 时间轴`}
            </h3>
            <span className="text-caption text-muted-foreground tabular-nums">{`${timelineBlocks.length} 项占用`}</span>
          </div>
          <div className="flex flex-col gap-2">
            {timelineBlocks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/60 px-3 py-5 text-center text-footnote text-muted-foreground">
                当天无固定日程
              </div>
            ) : (
              timelineBlocks.map((block) => {
                const meta = getLayerMeta(block.layerId);
                return (
                  <button
                    key={block.uri}
                    type="button"
                    onClick={() => setSelectedUri(block.item.uri)}
                    className="flex items-stretch gap-3 rounded-xl border border-border/55 bg-card/85 px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-card"
                  >
                    <div className="flex w-12 shrink-0 flex-col justify-between font-mono text-caption text-muted-foreground tabular-nums">
                      <span className="font-medium text-foreground/85">{block.startTime}</span>
                      <span className="text-muted-foreground/65">{block.endTime}</span>
                    </div>
                    <span
                      className="w-[3px] shrink-0 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                      <div className="truncate text-footnote font-medium text-foreground">
                        {block.title}
                      </div>
                      <div className="text-caption text-muted-foreground">
                        {block.isPlannedSlot ? "本地专注块" : meta.label}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <div className="flex flex-col gap-2 pt-2">
            <div className="px-0.5 text-caption font-medium text-muted-foreground">
              可用专注时段
            </div>
            {freeSlots.length === 0 ? (
              <div className="px-0.5 text-footnote text-muted-foreground">已排满</div>
            ) : (
              freeSlots.map((slot) => (
                <div
                  key={`${slot.startTime}-${slot.endTime}`}
                  className="flex items-center justify-between rounded-lg border border-dashed border-border/70 px-3 py-2 text-caption"
                >
                  <span className="font-mono text-foreground/80 tabular-nums">{`${slot.startTime} – ${slot.endTime}`}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {formatDuration(slot.durationMin)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
        <section className="grid min-h-0 grid-cols-1 gap-4 md:grid-cols-3">
          {STATUS_COLUMNS.map((col) => {
            const colItems = boardItems.filter((item) => item.effectiveStatus === col.id);
            const isOver = dragOverCol === col.id;
            return (
              <fieldset
                aria-label={col.label}
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol((prev) => (prev === col.id ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  const uri = e.dataTransfer?.getData("text/plain") || dragUri;
                  const target = store.items.find((i) => i.uri === uri);
                  if (target && target.effectiveStatus !== col.id) {
                    setStatus(target, col.id);
                  }
                  setDragUri(null);
                }}
                className={
                  "flex min-h-[320px] min-w-0 flex-col gap-2.5 rounded-2xl p-3 transition-colors " +
                  (isOver ? "bg-accent/70 ring-1 ring-border" : "bg-muted/35")
                }
              >
                <div className="mb-0.5 flex items-center justify-between px-1">
                  <span className="flex items-center gap-2 text-subheadline font-medium text-foreground">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col.dot }} />
                    {col.label}
                  </span>
                  <span className="font-mono text-caption text-muted-foreground tabular-nums">
                    {colItems.length}
                  </span>
                </div>
                {colItems.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border/45 p-4 text-caption text-muted-foreground/55">
                    拖拽任务至此
                  </div>
                ) : (
                  colItems.map((item) => {
                    const meta = getLayerMeta(item.layerId);
                    const overdue = isOverdue(item, anchorDate);
                    const cross = computeCrossDayLabel(item, anchorDate);
                    const isSelected = selectedUri === item.uri;
                    return (
                      <fieldset
                        aria-label={item.title}
                        key={item.uri}
                        draggable={true}
                        onDragStart={(e) => {
                          setDragUri(item.uri);
                          e.dataTransfer?.setData("text/plain", item.uri);
                        }}
                        onDragEnd={() => {
                          setDragUri(null);
                          setDragOverCol(null);
                        }}
                        className={
                          "group flex min-w-0 cursor-grab flex-col gap-2.5 rounded-xl border bg-card p-3 transition-all duration-150 active:cursor-grabbing " +
                          (isSelected
                            ? "border-foreground/25 shadow-sm"
                            : "border-border/55 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-border")
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                            <span>{item.code || meta.shortLabel}</span>
                            {overdue && (
                              <span className="rounded bg-destructive/12 px-1.5 py-px font-medium text-destructive">
                                逾期
                              </span>
                            )}
                            {!overdue && cross && (
                              <span className="font-mono text-muted-foreground/75">{cross}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => togglePin(item)}
                            title={item.pinned ? "取消固定" : "固定到今日看板"}
                            className={
                              "rounded p-0.5 transition-opacity hover:bg-muted " +
                              (item.pinned
                                ? "text-amber-500 opacity-100"
                                : "text-muted-foreground/60 opacity-0 group-hover:opacity-100")
                            }
                          >
                            <icons.Pin size={12} />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedUri(item.uri)}
                          className={
                            "text-left text-subheadline font-medium leading-snug hover:underline " +
                            (col.id === "done"
                              ? "line-through text-muted-foreground"
                              : "text-foreground")
                          }
                        >
                          {item.title}
                        </button>
                        {typeof item.progress === "number" && (
                          <div className="flex items-center gap-2">
                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${item.progress}%`,
                                  backgroundColor: meta.color,
                                }}
                              />
                            </div>
                            <span className="font-mono text-caption text-muted-foreground tabular-nums">{`${item.progress}%`}</span>
                          </div>
                        )}
                        {item.plannedSlot && (
                          <div className="flex items-center justify-between rounded-md bg-muted/70 px-2 py-1 text-caption text-muted-foreground">
                            <span className="font-mono tabular-nums">{`${timePartOf(item.plannedSlot.startAt)}–${timePartOf(item.plannedSlot.endAt)}`}</span>
                            <button
                              type="button"
                              onClick={() => clearSlot(item)}
                              className="text-muted-foreground/80 hover:text-foreground"
                            >
                              清除
                            </button>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-caption text-muted-foreground/75">
                            {item.priority
                              ? PRIORITY_LABEL[item.priority] || item.priority
                              : meta.label}
                          </span>
                          <div className="flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                            {col.id !== "doing" && (
                              <button
                                type="button"
                                onClick={() => setStatus(item, "doing")}
                                className="rounded-md bg-muted px-2 py-0.5 text-caption font-medium text-foreground/85 hover:bg-accent"
                              >
                                开始
                              </button>
                            )}
                            {col.id !== "done" && (
                              <button
                                type="button"
                                onClick={() => setStatus(item, "done")}
                                className="rounded-md bg-muted px-2 py-0.5 text-caption font-medium text-foreground/85 hover:bg-accent"
                              >
                                完成
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => triggerAskCoco(buildAskPrompt(item, anchorDate))}
                              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground"
                              title="问 Coco"
                            >
                              <icons.Sparkles size={11} />
                            </button>
                          </div>
                        </div>
                      </fieldset>
                    );
                  })
                )}
              </fieldset>
            );
          })}
        </section>
      </div>
    );
  }

  function renderDetailDrawer(view: PlannerView) {
    const { anchorDate, setSelectedUri, selectedItem, freeSlots, setStatus, assignSlot } = view;
    if (!selectedItem) return null;
    const meta = getLayerMeta(selectedItem.layerId);
    const timeRange =
      selectedItem.timeMode === "deadline"
        ? `截止 ${selectedItem.dueAt?.replace("T", " ").slice(0, 16) ?? "全天"}`
        : `${selectedItem.startAt?.replace("T", " ").slice(0, 16) ?? ""} – ${selectedItem.endAt?.replace("T", " ").slice(0, 16) ?? ""}`;

    return (
      <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border/50 bg-sidebar/60 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
              {meta.label}
              {selectedItem.code ? ` · ${selectedItem.code}` : ""}
            </span>
            <h3 className="text-headline font-semibold leading-snug text-foreground">
              {selectedItem.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setSelectedUri(null)}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="关闭详情"
          >
            <icons.X size={14} />
          </button>
        </div>
        {selectedItem.isRecurring && (
          <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-footnote text-muted-foreground">
            <icons.Lock size={12} />
            周期日程（只读，请在原日历客户端修改）
          </div>
        )}
        <div className="flex flex-col gap-2 rounded-xl border border-border/50 bg-card/80 p-3 text-footnote">
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">时间</span>
            <span className="text-right text-foreground tabular-nums">{timeRange}</span>
          </div>
          {selectedItem.location && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">地点</span>
              <span className="text-right text-foreground">{selectedItem.location}</span>
            </div>
          )}
          {selectedItem.owner && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">负责人</span>
              <span className="text-right text-foreground">{selectedItem.owner}</span>
            </div>
          )}
          {Array.isArray(selectedItem.participants) && selectedItem.participants.length > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">参与人</span>
              <span className="text-right text-foreground">
                {selectedItem.participants.join("、")}
              </span>
            </div>
          )}
        </div>
        {selectedItem.description && (
          <p className="text-footnote leading-relaxed text-muted-foreground">
            {selectedItem.description}
          </p>
        )}
        <div className="flex flex-col gap-2 border-t border-border/45 pt-3.5">
          <div className="text-caption font-medium text-muted-foreground">
            本地状态（不回写远端）
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1">
            {STATUS_COLUMNS.map((col) => (
              <button
                key={col.id}
                type="button"
                onClick={() => setStatus(selectedItem, col.id)}
                className={
                  "rounded-md py-1 text-caption font-medium transition-all " +
                  (selectedItem.effectiveStatus === col.id
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground")
                }
              >
                {col.label}
              </button>
            ))}
          </div>
        </div>
        {freeSlots.length > 0 && selectedItem.kind !== "meeting" && (
          <div className="flex flex-col gap-2 border-t border-border/45 pt-3.5">
            <div className="text-caption font-medium text-muted-foreground">安排到今日空闲时段</div>
            <div className="flex flex-wrap gap-1.5">
              {freeSlots.slice(0, 3).map((slot) => (
                <button
                  key={`${slot.startTime}-${slot.endTime}`}
                  type="button"
                  onClick={() => assignSlot(selectedItem, slot)}
                  className="rounded-md border border-border/60 bg-card px-2.5 py-1 font-mono text-caption text-foreground/85 tabular-nums transition-colors hover:bg-muted"
                >{`${slot.startTime}–${slot.endTime}`}</button>
              ))}
            </div>
          </div>
        )}
        <div className="mt-auto flex flex-col gap-2 border-t border-border/45 pt-3.5">
          <button
            type="button"
            onClick={() => triggerAskCoco(buildAskPrompt(selectedItem, anchorDate))}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <icons.Sparkles size={13} />问 Coco 协调这项任务
          </button>
          {selectedItem.sourceUrl && (
            <a
              href={selectedItem.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 rounded-lg border border-border/60 px-3 py-2 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <icons.ExternalLink size={12} />
              打开原平台
            </a>
          )}
        </div>
      </aside>
    );
  }

  return function PlannerWorkbench(
    props: {
      initialView?: string;
      initialSpan?: string;
      initialDate?: string;
      compact?: boolean;
    } = {},
  ) {
    const view = usePlannerView(props);
    const {
      todayKey,
      store,
      viewMode,
      setViewMode,
      calendarSpan,
      setCalendarSpan,
      anchorDate,
      setAnchorDate,
      railOpen,
      setRailOpen,
      toastMsg,
      navigate,
    } = view;
    return (
      <div
        className="flex h-full min-h-[560px] w-full flex-col overflow-hidden bg-background text-foreground"
        style={props.compact ? undefined : { paddingTop: "48px" }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setRailOpen((v) => !v)}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title={railOpen ? "收起侧栏" : "展开侧栏"}
              aria-label={railOpen ? "收起侧栏" : "展开侧栏"}
            >
              <icons.PanelToggle size={14} />
            </button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="上一周期"
              >
                <icons.ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(todayKey)}
                className="rounded-md px-2 py-1 text-footnote font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => navigate(1)}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="下一周期"
              >
                <icons.ChevronRight size={14} />
              </button>
            </div>
            <h2 className="truncate text-headline font-semibold tracking-tight text-foreground tabular-nums">
              {formatMonthTitle(anchorDate)}
            </h2>
            <span className="hidden rounded-md bg-muted px-2 py-0.5 text-caption text-muted-foreground sm:inline-flex">
              只读 · 演示数据
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {viewMode === "calendar" && (
              <div className="flex items-center rounded-lg bg-muted/75 p-0.5 text-caption">
                {[
                  { id: "week", label: "周" },
                  { id: "biweek", label: "双周" },
                  { id: "month", label: "月" },
                ].map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setCalendarSpan(sp.id)}
                    className={
                      "rounded-md px-2.5 py-1 font-medium transition-all " +
                      (calendarSpan === sp.id
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground")
                    }
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center rounded-lg bg-muted/75 p-0.5 text-footnote">
              {[
                { id: "calendar", label: "日历" },
                { id: "board", label: "今日看板" },
              ].map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setViewMode(mode.id)}
                  className={
                    "rounded-md px-2.5 py-1 font-medium transition-all " +
                    (viewMode === mode.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground")
                  }
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => triggerAskCoco(buildAskPrompt(null, anchorDate))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 py-1 text-footnote font-medium text-foreground transition-colors hover:bg-muted"
            >
              <icons.Sparkles size={12} />问 Coco
            </button>
          </div>
        </header>
        {store.error && (
          <div role="alert">
            {store.error}
            <button type="button" onClick={() => void store.refresh()}>
              刷新
            </button>
          </div>
        )}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {renderRail(view)}
          {viewMode === "calendar" ? renderCalendarView(view) : renderBoardView(view)}
          {renderDetailDrawer(view)}
        </div>
        {toastMsg && (
          <div
            role="status"
            className="fixed bottom-5 right-5 z-50 rounded-xl border border-border/70 bg-popover px-3.5 py-2 text-footnote text-popover-foreground shadow-lg"
          >
            {toastMsg}
          </div>
        )}
      </div>
    );
  };
}
