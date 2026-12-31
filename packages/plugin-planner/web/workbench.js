import { getLayerMeta, PLANNER_LAYERS } from "../contract.js";
import { createPlannerIcons } from "./icons.js";
import {
  addDays,
  buildDateRange,
  buildMiniMonthMatrix,
  computeCrossDayLabel,
  computeFreeSlots,
  computeUpNext,
  dateKeyOf,
  formatDateKey,
  formatMonthTitle,
  formatShortDay,
  getBoardItemsForDate,
  getTimelineBlocksForDate,
  getWeekdayLabel,
  isOverdue,
  itemCoversDate,
  itemOverlapsRange,
  timePartOf,
} from "./mock-data.js";
import { usePlannerStore } from "./store.js";

const STATUS_COLUMNS = [
  { id: "todo", label: "待开始", dot: "#94a3b8" },
  { id: "doing", label: "进行中", dot: "#3b82f6" },
  { id: "done", label: "已完成", dot: "#10b981" },
];

const PRIORITY_LABEL = {
  urgent: "紧急",
  high: "高优",
  medium: "常规",
  low: "低优",
};

function initialsOf(name) {
  if (!name) return "?";
  const s = String(name).trim();
  return s.length <= 1 ? s : s.slice(-1);
}

function getMondayStart(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return formatDateKey(dt);
}

function isWeekend(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return day === 0 || day === 6;
}

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

function buildAskPrompt(item, todayKey) {
  if (!item) {
    return `请帮我查看 ${todayKey} 的日程安排、空闲时段和今日看板任务，并给出优先执行顺序建议。`;
  }
  const timeInfo =
    item.timeMode === "deadline"
      ? `截止 ${item.dueAt?.replace("T", " ").slice(0, 16) ?? ""}`
      : `${item.startAt?.replace("T", " ").slice(0, 16) ?? ""} ~ ${item.endAt?.replace("T", " ").slice(0, 16) ?? ""}`;
  return `请围绕这项日程/任务给我建议（不修改远端数据）：「${item.title}」（来源：${getLayerMeta(item.layerId).label}，${timeInfo}，当前本地状态：${item.effectiveStatus}）。`;
}

export function createPlannerWorkbench(React, host = {}) {
  const h = React.createElement;
  const icons = createPlannerIcons(React);
  const invokeOperation = host.invokeOperation;

  function triggerAskCoco(promptText) {
    if (typeof host.onAskCoco === "function") {
      host.onAskCoco(promptText);
      return;
    }
    if (typeof host.copyText === "function") {
      host.copyText(promptText).catch(() => {});
    }
  }

  return function PlannerWorkbench(props = {}) {
    const todayKey = React.useMemo(() => formatDateKey(new Date()), []);
    const store = usePlannerStore(React, invokeOperation);

    const [viewMode, setViewMode] = React.useState(props.initialView || "calendar");
    const [calendarSpan, setCalendarSpan] = React.useState(props.initialSpan || "week");
    const [anchorDate, setAnchorDate] = React.useState(props.initialDate || todayKey);
    const [railOpen, setRailOpen] = React.useState(!props.compact);
    const [visibleLayers, setVisibleLayers] = React.useState(() => {
      const init = {};
      for (const l of PLANNER_LAYERS) init[l.id] = true;
      return init;
    });
    const [selectedUri, setSelectedUri] = React.useState(null);
    const [dragUri, setDragUri] = React.useState(null);
    const [dragOverCol, setDragOverCol] = React.useState(null);
    const [toastMsg, setToastMsg] = React.useState("");

    const flash = React.useCallback((msg) => {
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
      const counts = {};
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
      const start = getMondayStart(anchorDate);
      return buildDateRange(start, calendarSpan === "biweek" ? 14 : 7);
    }, [anchorDate, calendarSpan]);

    const navigate = (dir) => {
      if (viewMode === "board") {
        setAnchorDate(addDays(anchorDate, dir));
        return;
      }
      const step = calendarSpan === "month" ? 28 : calendarSpan === "biweek" ? 14 : 7;
      setAnchorDate(addDays(anchorDate, dir * step));
    };

    const toggleLayer = (layerId) => {
      setVisibleLayers((prev) => ({ ...prev, [layerId]: !prev[layerId] }));
    };

    const setStatus = (item, status) => {
      store.updateOverlay(item.uri, { localStatus: status });
      const label = STATUS_COLUMNS.find((c) => c.id === status)?.label ?? status;
      flash(`已本地移至「${label}」`);
    };

    const togglePin = (item) => {
      const next = !item.pinned;
      store.updateOverlay(item.uri, { pinned: next });
      flash(next ? "已固定到今日看板" : "已取消固定");
    };

    const assignSlot = (item, slot) => {
      store.updateOverlay(item.uri, {
        plannedSlot: {
          startAt: `${anchorDate}T${slot.startTime}:00`,
          endAt: `${anchorDate}T${slot.endTime}:00`,
        },
        localStatus: item.effectiveStatus === "done" ? "done" : "doing",
      });
      flash(`已排入 ${slot.startTime}–${slot.endTime}`);
    };

    const clearSlot = (item) => {
      store.updateOverlay(item.uri, { plannedSlot: null });
      flash("已移除专注时间块");
    };

    function renderEventChip(item, dateKey, compact = false) {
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
        return h(
          "button",
          {
            key: `${item.uri}-${dateKey}`,
            type: "button",
            onClick: () => setSelectedUri(item.uri),
            title: `${item.title} · ${meta.label}`,
            className:
              "flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors " +
              (isSelected ? "bg-accent text-foreground " : "hover:bg-muted/80 ") +
              (isDone ? "opacity-45" : ""),
          },
          h("span", {
            className: "h-1.5 w-1.5 shrink-0 rounded-full",
            style: { backgroundColor: meta.color },
          }),
          h(
            "span",
            {
              className:
                "truncate text-caption " +
                (isDone ? "line-through text-muted-foreground" : "text-foreground"),
            },
            item.title,
          ),
        );
      }

      return h(
        "button",
        {
          key: `${item.uri}-${dateKey}`,
          type: "button",
          onClick: () => setSelectedUri(item.uri),
          className:
            "group relative flex w-full flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-all duration-150 " +
            (isSelected
              ? "border-foreground/25 bg-accent/80 shadow-xs "
              : "border-border/55 bg-card/85 hover:border-border hover:bg-card ") +
            (isDone ? "opacity-50" : ""),
        },
        // Top line: subtle color dot + title + lock if recurring
        h(
          "div",
          { className: "flex items-start justify-between gap-1.5" },
          h(
            "div",
            { className: "flex min-w-0 items-start gap-1.5" },
            h("span", {
              className: "mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full",
              style: { backgroundColor: meta.color },
            }),
            h(
              "span",
              {
                className:
                  "line-clamp-2 text-footnote font-medium leading-snug " +
                  (isDone ? "line-through text-muted-foreground" : "text-foreground"),
              },
              item.title,
            ),
          ),
          item.isRecurring &&
            h(
              "span",
              {
                className: "mt-0.5 shrink-0 text-muted-foreground/60",
                title: "周期日程（只读）",
              },
              h(icons.Lock, { size: 11 }),
            ),
        ),
        // Quiet metadata row
        h(
          "div",
          {
            className:
              "flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-3 text-caption text-muted-foreground tabular-nums",
          },
          h("span", null, timeLabel),
          crossLabel && h("span", { className: "font-mono text-muted-foreground/80" }, crossLabel),
          !crossLabel &&
            item.code &&
            h("span", { className: "font-mono text-muted-foreground/75" }, item.code),
        ),
        // Progress bar for ShotGrid / TAPD tasks
        typeof item.progress === "number" &&
          h(
            "div",
            { className: "flex items-center gap-2 pl-3 pt-0.5" },
            h(
              "div",
              { className: "h-1 flex-1 overflow-hidden rounded-full bg-muted" },
              h("div", {
                className: "h-full rounded-full transition-all",
                style: { width: `${item.progress}%`, backgroundColor: meta.color },
              }),
            ),
            h(
              "span",
              { className: "font-mono text-caption text-muted-foreground tabular-nums" },
              `${item.progress}%`,
            ),
          ),
        // Bottom row for meetings (Join Call + overlapping avatars)
        isMeeting &&
          h(
            "div",
            { className: "flex items-center justify-between pl-3 pt-0.5" },
            h(
              "span",
              {
                className:
                  "inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-caption font-medium text-foreground/85",
              },
              h(icons.Video, { size: 11 }),
              "入会",
            ),
            Array.isArray(item.participants) &&
              item.participants.length > 0 &&
              h(
                "span",
                { className: "flex -space-x-1" },
                item.participants.slice(0, 3).map((p) =>
                  h(
                    "span",
                    {
                      key: p,
                      title: p,
                      className:
                        "inline-flex h-4 w-4 items-center justify-center rounded-full border border-background bg-muted text-caption font-medium text-muted-foreground",
                    },
                    initialsOf(p),
                  ),
                ),
              ),
          ),
      );
    }

    function renderRail() {
      if (!railOpen) return null;
      return h(
        "aside",
        {
          className:
            "flex w-56 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border/50 bg-sidebar/55 px-3 py-4",
        },
        // Mini month picker
        h(
          "div",
          null,
          h(
            "div",
            { className: "mb-2.5 flex items-center justify-between px-1" },
            h(
              "span",
              { className: "text-footnote font-semibold text-foreground tabular-nums" },
              formatMonthTitle(anchorDate),
            ),
            h(
              "div",
              { className: "flex items-center gap-0.5" },
              h(
                "button",
                {
                  type: "button",
                  onClick: () => setAnchorDate(addDays(anchorDate, -28)),
                  className:
                    "rounded-md p-1 text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground",
                  "aria-label": "上月",
                },
                h(icons.ChevronLeft, { size: 13 }),
              ),
              h(
                "button",
                {
                  type: "button",
                  onClick: () => setAnchorDate(addDays(anchorDate, 28)),
                  className:
                    "rounded-md p-1 text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground",
                  "aria-label": "下月",
                },
                h(icons.ChevronRight, { size: 13 }),
              ),
            ),
          ),
          h(
            "div",
            {
              className:
                "grid grid-cols-7 gap-y-0.5 text-center text-caption text-muted-foreground/75",
            },
            ["一", "二", "三", "四", "五", "六", "日"].map((d) =>
              h("div", { key: d, className: "py-0.5" }, d),
            ),
            miniMonth.flat().map((cell) => {
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === anchorDate;
              return h(
                "button",
                {
                  key: cell.dateKey,
                  type: "button",
                  onClick: () => setAnchorDate(cell.dateKey),
                  className:
                    "mx-auto flex h-6 w-6 items-center justify-center rounded-full text-caption tabular-nums transition-colors " +
                    (isSelected
                      ? "bg-primary font-semibold text-primary-foreground "
                      : isToday
                        ? "font-semibold text-foreground ring-1 ring-border "
                        : cell.inMonth
                          ? "text-foreground/85 hover:bg-sidebar-hover "
                          : "text-muted-foreground/35 hover:bg-sidebar-hover "),
                },
                cell.day,
              );
            }),
          ),
        ),
        // Layer visibility filters
        h(
          "div",
          null,
          h(
            "div",
            { className: "mb-1.5 px-1.5 text-caption font-medium text-muted-foreground" },
            "数据源",
          ),
          h(
            "div",
            { className: "flex flex-col gap-0.5" },
            PLANNER_LAYERS.map((layer) => {
              const checked = visibleLayers[layer.id] !== false;
              return h(
                "button",
                {
                  key: layer.id,
                  type: "button",
                  onClick: () => toggleLayer(layer.id),
                  className:
                    "flex items-center justify-between rounded-md px-1.5 py-1.5 text-footnote transition-colors hover:bg-sidebar-hover " +
                    (checked ? "text-foreground" : "text-muted-foreground/60"),
                },
                h(
                  "span",
                  { className: "flex items-center gap-2" },
                  h("span", {
                    className: "h-2 w-2 rounded-full transition-opacity",
                    style: {
                      backgroundColor: layer.color,
                      opacity: checked ? 1 : 0.25,
                    },
                  }),
                  h("span", { className: checked ? "" : "line-through" }, layer.label),
                ),
                h(
                  "span",
                  { className: "font-mono text-caption text-muted-foreground/70 tabular-nums" },
                  layerCounts[layer.id] || 0,
                ),
              );
            }),
          ),
        ),
        // Up Next
        h(
          "div",
          null,
          h(
            "div",
            { className: "mb-2 px-1.5 text-caption font-medium text-muted-foreground" },
            "接下来",
          ),
          upNextItems.length === 0
            ? h("div", { className: "px-1.5 text-footnote text-muted-foreground" }, "暂无后续安排")
            : h(
                "div",
                { className: "flex flex-col gap-1" },
                upNextItems.map((item) => {
                  const meta = getLayerMeta(item.layerId);
                  const dKey =
                    item.timeMode === "deadline" ? dateKeyOf(item.dueAt) : dateKeyOf(item.startAt);
                  const tStr =
                    item.timeMode === "deadline"
                      ? timePartOf(item.dueAt)
                      : timePartOf(item.startAt);
                  return h(
                    "button",
                    {
                      key: item.uri,
                      type: "button",
                      onClick: () => setSelectedUri(item.uri),
                      className:
                        "flex flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sidebar-hover",
                    },
                    h(
                      "div",
                      { className: "flex items-center gap-2" },
                      h("span", {
                        className: "h-1.5 w-1.5 shrink-0 rounded-full",
                        style: { backgroundColor: meta.color },
                      }),
                      h(
                        "span",
                        { className: "truncate text-footnote font-medium text-foreground" },
                        item.title,
                      ),
                    ),
                    h(
                      "div",
                      { className: "pl-3.5 text-caption text-muted-foreground tabular-nums" },
                      `${dKey === todayKey ? "今天" : formatShortDay(dKey)} ${tStr || "全天"}`,
                    ),
                  );
                }),
              ),
        ),
      );
    }

    function renderCalendarView() {
      const rangeStart = calendarDays[0];
      const rangeEnd = calendarDays[calendarDays.length - 1];
      const inRangeItems = filteredItems.filter((item) =>
        itemOverlapsRange(item, rangeStart, rangeEnd),
      );

      if (calendarSpan === "month") {
        return h(
          "div",
          { className: "flex min-h-0 flex-1 flex-col overflow-hidden" },
          h(
            "div",
            {
              className:
                "grid grid-cols-7 border-b border-border/50 text-center text-caption font-medium text-muted-foreground",
            },
            ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((d) =>
              h("div", { key: d, className: "py-2" }, d),
            ),
          ),
          h(
            "div",
            { className: "grid flex-1 auto-rows-fr grid-cols-7 overflow-y-auto" },
            calendarDays.map((dateKey) => {
              const isToday = dateKey === todayKey;
              const dayItems = inRangeItems.filter((item) => itemCoversDate(item, dateKey));
              return h(
                "div",
                {
                  key: dateKey,
                  className:
                    "flex min-h-[112px] flex-col gap-1 border-b border-r border-border/35 p-2 " +
                    (isToday ? "bg-muted/35" : isWeekend(dateKey) ? "bg-muted/15" : ""),
                },
                h(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      setAnchorDate(dateKey);
                      setViewMode("board");
                    },
                    title: "打开该日看板",
                    className:
                      "mb-1 flex h-6 w-6 items-center justify-center rounded-full text-caption font-medium tabular-nums transition-colors " +
                      (isToday
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"),
                  },
                  dateKey.slice(8),
                ),
                dayItems.slice(0, 3).map((item) => renderEventChip(item, dateKey, true)),
                dayItems.length > 3 &&
                  h(
                    "div",
                    { className: "px-1.5 text-caption text-muted-foreground/75" },
                    `+ ${dayItems.length - 3} 项`,
                  ),
              );
            }),
          ),
        );
      }

      const rows =
        calendarSpan === "biweek"
          ? [calendarDays.slice(0, 7), calendarDays.slice(7, 14)]
          : [calendarDays];

      return h(
        "div",
        { className: "flex min-h-0 flex-1 flex-col overflow-y-auto" },
        rows.map((weekKeys, rowIdx) =>
          h(
            "div",
            {
              key: `wk-${rowIdx}`,
              className: "grid min-h-[320px] flex-1 grid-cols-7 border-b border-border/45",
            },
            weekKeys.map((dateKey) => {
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

              return h(
                "div",
                {
                  key: dateKey,
                  className:
                    "flex flex-col gap-2 border-r border-border/35 px-2 py-2.5 last:border-r-0 " +
                    (isToday ? "bg-muted/25" : weekend ? "bg-muted/10" : ""),
                },
                h(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      setAnchorDate(dateKey);
                      setViewMode("board");
                    },
                    title: "切换到该日看板",
                    className:
                      "mb-1 flex items-center justify-between rounded-lg px-1.5 py-1 transition-colors hover:bg-muted/70",
                  },
                  h(
                    "span",
                    {
                      className:
                        "text-caption font-medium " +
                        (isToday ? "text-foreground" : "text-muted-foreground"),
                    },
                    getWeekdayLabel(dateKey),
                  ),
                  h(
                    "span",
                    {
                      className:
                        "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-footnote font-semibold tabular-nums " +
                        (isToday
                          ? "bg-primary text-primary-foreground"
                          : isAnchor
                            ? "text-foreground ring-1 ring-border"
                            : "text-foreground/80"),
                    },
                    formatShortDay(dateKey),
                  ),
                ),
                dayItems.length === 0
                  ? h(
                      "div",
                      { className: "mt-6 text-center text-caption text-muted-foreground/35" },
                      "—",
                    )
                  : dayItems.map((item) => renderEventChip(item, dateKey, false)),
              );
            }),
          ),
        ),
      );
    }

    function renderBoardView() {
      return h(
        "div",
        {
          className:
            "grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto px-5 py-4 xl:grid-cols-[290px_1fr]",
        },
        // Left: Calm Time-blocking Timeline
        h(
          "section",
          { className: "flex flex-col gap-4" },
          h(
            "div",
            { className: "flex items-baseline justify-between px-0.5" },
            h(
              "h3",
              { className: "text-subheadline font-semibold text-foreground" },
              anchorDate === todayKey ? "今日时间轴" : `${formatShortDay(anchorDate)} 时间轴`,
            ),
            h(
              "span",
              { className: "text-caption text-muted-foreground tabular-nums" },
              `${timelineBlocks.length} 项占用`,
            ),
          ),
          h(
            "div",
            { className: "flex flex-col gap-2" },
            timelineBlocks.length === 0
              ? h(
                  "div",
                  {
                    className:
                      "rounded-xl border border-dashed border-border/60 px-3 py-5 text-center text-footnote text-muted-foreground",
                  },
                  "当天无固定日程",
                )
              : timelineBlocks.map((block) => {
                  const meta = getLayerMeta(block.layerId);
                  return h(
                    "button",
                    {
                      key: block.uri,
                      type: "button",
                      onClick: () => setSelectedUri(block.item.uri),
                      className:
                        "flex items-stretch gap-3 rounded-xl border border-border/55 bg-card/85 px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-card",
                    },
                    h(
                      "div",
                      {
                        className:
                          "flex w-12 shrink-0 flex-col justify-between font-mono text-caption text-muted-foreground tabular-nums",
                      },
                      h("span", { className: "font-medium text-foreground/85" }, block.startTime),
                      h("span", { className: "text-muted-foreground/65" }, block.endTime),
                    ),
                    h("span", {
                      className: "w-[3px] shrink-0 rounded-full",
                      style: { backgroundColor: meta.color },
                    }),
                    h(
                      "div",
                      { className: "flex min-w-0 flex-1 flex-col justify-center gap-0.5" },
                      h(
                        "div",
                        { className: "truncate text-footnote font-medium text-foreground" },
                        block.title,
                      ),
                      h(
                        "div",
                        { className: "text-caption text-muted-foreground" },
                        block.isPlannedSlot ? "本地专注块" : meta.label,
                      ),
                    ),
                  );
                }),
          ),
          // Open focus slots
          h(
            "div",
            { className: "flex flex-col gap-2 pt-2" },
            h(
              "div",
              { className: "px-0.5 text-caption font-medium text-muted-foreground" },
              "可用专注时段",
            ),
            freeSlots.length === 0
              ? h("div", { className: "px-0.5 text-footnote text-muted-foreground" }, "已排满")
              : freeSlots.map((slot) =>
                  h(
                    "div",
                    {
                      key: `${slot.startTime}-${slot.endTime}`,
                      className:
                        "flex items-center justify-between rounded-lg border border-dashed border-border/70 px-3 py-2 text-caption",
                    },
                    h(
                      "span",
                      { className: "font-mono text-foreground/80 tabular-nums" },
                      `${slot.startTime} – ${slot.endTime}`,
                    ),
                    h(
                      "span",
                      { className: "text-muted-foreground tabular-nums" },
                      formatDuration(slot.durationMin),
                    ),
                  ),
                ),
          ),
        ),
        // Right: Clean 3-column Kanban
        h(
          "section",
          { className: "grid min-h-0 grid-cols-1 gap-4 md:grid-cols-3" },
          STATUS_COLUMNS.map((col) => {
            const colItems = boardItems.filter((item) => item.effectiveStatus === col.id);
            const isOver = dragOverCol === col.id;
            return h(
              "div",
              {
                key: col.id,
                onDragOver: (e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                },
                onDragLeave: () => setDragOverCol((prev) => (prev === col.id ? null : prev)),
                onDrop: (e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  const uri = e.dataTransfer?.getData("text/plain") || dragUri;
                  const target = store.items.find((i) => i.uri === uri);
                  if (target && target.effectiveStatus !== col.id) {
                    setStatus(target, col.id);
                  }
                  setDragUri(null);
                },
                className:
                  "flex min-h-[320px] flex-col gap-2.5 rounded-2xl p-3 transition-colors " +
                  (isOver ? "bg-accent/70 ring-1 ring-border" : "bg-muted/35"),
              },
              // Column header
              h(
                "div",
                { className: "mb-0.5 flex items-center justify-between px-1" },
                h(
                  "span",
                  {
                    className:
                      "flex items-center gap-2 text-subheadline font-medium text-foreground",
                  },
                  h("span", {
                    className: "h-2 w-2 rounded-full",
                    style: { backgroundColor: col.dot },
                  }),
                  col.label,
                ),
                h(
                  "span",
                  { className: "font-mono text-caption text-muted-foreground tabular-nums" },
                  colItems.length,
                ),
              ),
              colItems.length === 0
                ? h(
                    "div",
                    {
                      className:
                        "flex flex-1 items-center justify-center rounded-xl border border-dashed border-border/45 p-4 text-caption text-muted-foreground/55",
                    },
                    "拖拽任务至此",
                  )
                : colItems.map((item) => {
                    const meta = getLayerMeta(item.layerId);
                    const overdue = isOverdue(item, anchorDate);
                    const cross = computeCrossDayLabel(item, anchorDate);
                    const isSelected = selectedUri === item.uri;
                    return h(
                      "div",
                      {
                        key: item.uri,
                        draggable: true,
                        onDragStart: (e) => {
                          setDragUri(item.uri);
                          e.dataTransfer?.setData("text/plain", item.uri);
                        },
                        onDragEnd: () => {
                          setDragUri(null);
                          setDragOverCol(null);
                        },
                        className:
                          "group flex cursor-grab flex-col gap-2.5 rounded-xl border bg-card p-3 transition-all duration-150 active:cursor-grabbing " +
                          (isSelected
                            ? "border-foreground/25 shadow-sm"
                            : "border-border/55 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-border"),
                      },
                      // Top meta line
                      h(
                        "div",
                        { className: "flex items-center justify-between gap-2" },
                        h(
                          "div",
                          {
                            className:
                              "flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground",
                          },
                          h("span", {
                            className: "h-1.5 w-1.5 shrink-0 rounded-full",
                            style: { backgroundColor: meta.color },
                          }),
                          h("span", null, item.code || meta.shortLabel),
                          overdue &&
                            h(
                              "span",
                              {
                                className:
                                  "rounded bg-destructive/12 px-1.5 py-px font-medium text-destructive",
                              },
                              "逾期",
                            ),
                          !overdue &&
                            cross &&
                            h("span", { className: "font-mono text-muted-foreground/75" }, cross),
                        ),
                        h(
                          "button",
                          {
                            type: "button",
                            onClick: () => togglePin(item),
                            title: item.pinned ? "取消固定" : "固定到今日看板",
                            className:
                              "rounded p-0.5 transition-opacity hover:bg-muted " +
                              (item.pinned
                                ? "text-amber-500 opacity-100"
                                : "text-muted-foreground/60 opacity-0 group-hover:opacity-100"),
                          },
                          h(icons.Pin, { size: 12 }),
                        ),
                      ),
                      // Title
                      h(
                        "button",
                        {
                          type: "button",
                          onClick: () => setSelectedUri(item.uri),
                          className:
                            "text-left text-subheadline font-medium leading-snug hover:underline " +
                            (col.id === "done"
                              ? "line-through text-muted-foreground"
                              : "text-foreground"),
                        },
                        item.title,
                      ),
                      // Progress bar
                      typeof item.progress === "number" &&
                        h(
                          "div",
                          { className: "flex items-center gap-2" },
                          h(
                            "div",
                            { className: "h-1 flex-1 overflow-hidden rounded-full bg-muted" },
                            h("div", {
                              className: "h-full rounded-full",
                              style: { width: `${item.progress}%`, backgroundColor: meta.color },
                            }),
                          ),
                          h(
                            "span",
                            {
                              className:
                                "font-mono text-caption text-muted-foreground tabular-nums",
                            },
                            `${item.progress}%`,
                          ),
                        ),
                      // Assigned focus slot
                      item.plannedSlot &&
                        h(
                          "div",
                          {
                            className:
                              "flex items-center justify-between rounded-md bg-muted/70 px-2 py-1 text-caption text-muted-foreground",
                          },
                          h(
                            "span",
                            { className: "font-mono tabular-nums" },
                            `${timePartOf(item.plannedSlot.startAt)}–${timePartOf(item.plannedSlot.endAt)}`,
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              onClick: () => clearSlot(item),
                              className: "text-muted-foreground/80 hover:text-foreground",
                            },
                            "清除",
                          ),
                        ),
                      // Footer metadata + hover actions
                      h(
                        "div",
                        { className: "flex items-center justify-between gap-2 pt-0.5" },
                        h(
                          "span",
                          { className: "text-caption text-muted-foreground/75" },
                          item.priority
                            ? PRIORITY_LABEL[item.priority] || item.priority
                            : meta.label,
                        ),
                        h(
                          "div",
                          {
                            className:
                              "flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100",
                          },
                          col.id !== "doing" &&
                            h(
                              "button",
                              {
                                type: "button",
                                onClick: () => setStatus(item, "doing"),
                                className:
                                  "rounded-md bg-muted px-2 py-0.5 text-caption font-medium text-foreground/85 hover:bg-accent",
                              },
                              "开始",
                            ),
                          col.id !== "done" &&
                            h(
                              "button",
                              {
                                type: "button",
                                onClick: () => setStatus(item, "done"),
                                className:
                                  "rounded-md bg-muted px-2 py-0.5 text-caption font-medium text-foreground/85 hover:bg-accent",
                              },
                              "完成",
                            ),
                          h(
                            "button",
                            {
                              type: "button",
                              onClick: () => triggerAskCoco(buildAskPrompt(item, anchorDate)),
                              className:
                                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground",
                              title: "问 Coco",
                            },
                            h(icons.Sparkles, { size: 11 }),
                          ),
                        ),
                      ),
                    );
                  }),
            );
          }),
        ),
      );
    }

    function renderDetailDrawer() {
      if (!selectedItem) return null;
      const meta = getLayerMeta(selectedItem.layerId);
      const timeRange =
        selectedItem.timeMode === "deadline"
          ? `截止 ${selectedItem.dueAt?.replace("T", " ").slice(0, 16) ?? "全天"}`
          : `${selectedItem.startAt?.replace("T", " ").slice(0, 16) ?? ""} – ${selectedItem.endAt?.replace("T", " ").slice(0, 16) ?? ""}`;

      return h(
        "aside",
        {
          className:
            "flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border/50 bg-sidebar/60 p-4",
        },
        h(
          "div",
          { className: "flex items-start justify-between gap-2" },
          h(
            "div",
            { className: "flex flex-col gap-1.5" },
            h(
              "span",
              { className: "inline-flex items-center gap-1.5 text-caption text-muted-foreground" },
              h("span", {
                className: "h-2 w-2 rounded-full",
                style: { backgroundColor: meta.color },
              }),
              meta.label,
              selectedItem.code ? ` · ${selectedItem.code}` : "",
            ),
            h(
              "h3",
              { className: "text-headline font-semibold leading-snug text-foreground" },
              selectedItem.title,
            ),
          ),
          h(
            "button",
            {
              type: "button",
              onClick: () => setSelectedUri(null),
              className:
                "rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              "aria-label": "关闭详情",
            },
            h(icons.X, { size: 14 }),
          ),
        ),
        selectedItem.isRecurring &&
          h(
            "div",
            {
              className:
                "flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-footnote text-muted-foreground",
            },
            h(icons.Lock, { size: 12 }),
            "周期日程（只读，请在企微客户端修改）",
          ),
        h(
          "div",
          {
            className:
              "flex flex-col gap-2 rounded-xl border border-border/50 bg-card/80 p-3 text-footnote",
          },
          h(
            "div",
            { className: "flex justify-between gap-2" },
            h("span", { className: "text-muted-foreground" }, "时间"),
            h("span", { className: "text-right text-foreground tabular-nums" }, timeRange),
          ),
          selectedItem.location &&
            h(
              "div",
              { className: "flex justify-between gap-2" },
              h("span", { className: "text-muted-foreground" }, "地点"),
              h("span", { className: "text-right text-foreground" }, selectedItem.location),
            ),
          selectedItem.owner &&
            h(
              "div",
              { className: "flex justify-between gap-2" },
              h("span", { className: "text-muted-foreground" }, "负责人"),
              h("span", { className: "text-right text-foreground" }, selectedItem.owner),
            ),
          Array.isArray(selectedItem.participants) &&
            selectedItem.participants.length > 0 &&
            h(
              "div",
              { className: "flex justify-between gap-2" },
              h("span", { className: "text-muted-foreground" }, "参与人"),
              h(
                "span",
                { className: "text-right text-foreground" },
                selectedItem.participants.join("、"),
              ),
            ),
        ),
        selectedItem.description &&
          h(
            "p",
            { className: "text-footnote leading-relaxed text-muted-foreground" },
            selectedItem.description,
          ),
        // Segmented status control (local overlay)
        h(
          "div",
          { className: "flex flex-col gap-2 border-t border-border/45 pt-3.5" },
          h(
            "div",
            { className: "text-caption font-medium text-muted-foreground" },
            "本地状态（不回写远端）",
          ),
          h(
            "div",
            { className: "grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1" },
            STATUS_COLUMNS.map((col) =>
              h(
                "button",
                {
                  key: col.id,
                  type: "button",
                  onClick: () => setStatus(selectedItem, col.id),
                  className:
                    "rounded-md py-1 text-caption font-medium transition-all " +
                    (selectedItem.effectiveStatus === col.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"),
                },
                col.label,
              ),
            ),
          ),
        ),
        freeSlots.length > 0 &&
          selectedItem.kind !== "meeting" &&
          h(
            "div",
            { className: "flex flex-col gap-2 border-t border-border/45 pt-3.5" },
            h(
              "div",
              { className: "text-caption font-medium text-muted-foreground" },
              "安排到今日空闲时段",
            ),
            h(
              "div",
              { className: "flex flex-wrap gap-1.5" },
              freeSlots.slice(0, 3).map((slot) =>
                h(
                  "button",
                  {
                    key: `${slot.startTime}-${slot.endTime}`,
                    type: "button",
                    onClick: () => assignSlot(selectedItem, slot),
                    className:
                      "rounded-md border border-border/60 bg-card px-2.5 py-1 font-mono text-caption text-foreground/85 tabular-nums transition-colors hover:bg-muted",
                  },
                  `${slot.startTime}–${slot.endTime}`,
                ),
              ),
            ),
          ),
        h(
          "div",
          { className: "mt-auto flex flex-col gap-2 border-t border-border/45 pt-3.5" },
          h(
            "button",
            {
              type: "button",
              onClick: () => triggerAskCoco(buildAskPrompt(selectedItem, anchorDate)),
              className:
                "flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90",
            },
            h(icons.Sparkles, { size: 13 }),
            "问 Coco 协调这项任务",
          ),
          selectedItem.sourceUrl &&
            h(
              "a",
              {
                href: selectedItem.sourceUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                className:
                  "flex items-center justify-center gap-1.5 rounded-lg border border-border/60 px-3 py-2 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              },
              h(icons.ExternalLink, { size: 12 }),
              "打开原平台",
            ),
        ),
      );
    }

    return h(
      "div",
      {
        className:
          "flex h-full min-h-[560px] w-full flex-col overflow-hidden bg-background text-foreground",
        style: props.compact ? undefined : { paddingTop: "48px" },
      },
      // Clean single-row toolbar
      h(
        "header",
        {
          className:
            "flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4",
        },
        h(
          "div",
          { className: "flex min-w-0 items-center gap-2.5" },
          h(
            "button",
            {
              type: "button",
              onClick: () => setRailOpen((v) => !v),
              className:
                "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              title: railOpen ? "收起侧栏" : "展开侧栏",
              "aria-label": railOpen ? "收起侧栏" : "展开侧栏",
            },
            h(icons.PanelToggle, { size: 14 }),
          ),
          h(
            "div",
            { className: "flex items-center gap-0.5" },
            h(
              "button",
              {
                type: "button",
                onClick: () => navigate(-1),
                className:
                  "rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                "aria-label": "上一周期",
              },
              h(icons.ChevronLeft, { size: 14 }),
            ),
            h(
              "button",
              {
                type: "button",
                onClick: () => setAnchorDate(todayKey),
                className:
                  "rounded-md px-2 py-1 text-footnote font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              },
              "今天",
            ),
            h(
              "button",
              {
                type: "button",
                onClick: () => navigate(1),
                className:
                  "rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                "aria-label": "下一周期",
              },
              h(icons.ChevronRight, { size: 14 }),
            ),
          ),
          h(
            "h2",
            {
              className:
                "truncate text-headline font-semibold tracking-tight text-foreground tabular-nums",
            },
            formatMonthTitle(anchorDate),
          ),
          h(
            "span",
            {
              className:
                "hidden rounded-md bg-muted px-2 py-0.5 text-caption text-muted-foreground sm:inline-flex",
            },
            "只读 · 演示数据",
          ),
        ),
        h(
          "div",
          { className: "flex shrink-0 items-center gap-2" },
          viewMode === "calendar" &&
            h(
              "div",
              { className: "flex items-center rounded-lg bg-muted/75 p-0.5 text-caption" },
              [
                { id: "week", label: "周" },
                { id: "biweek", label: "双周" },
                { id: "month", label: "月" },
              ].map((sp) =>
                h(
                  "button",
                  {
                    key: sp.id,
                    type: "button",
                    onClick: () => setCalendarSpan(sp.id),
                    className:
                      "rounded-md px-2.5 py-1 font-medium transition-all " +
                      (calendarSpan === sp.id
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"),
                  },
                  sp.label,
                ),
              ),
            ),
          h(
            "div",
            { className: "flex items-center rounded-lg bg-muted/75 p-0.5 text-footnote" },
            [
              { id: "calendar", label: "日历" },
              { id: "board", label: "今日看板" },
            ].map((mode) =>
              h(
                "button",
                {
                  key: mode.id,
                  type: "button",
                  onClick: () => setViewMode(mode.id),
                  className:
                    "rounded-md px-2.5 py-1 font-medium transition-all " +
                    (viewMode === mode.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"),
                },
                mode.label,
              ),
            ),
          ),
          h(
            "button",
            {
              type: "button",
              onClick: () => triggerAskCoco(buildAskPrompt(null, anchorDate)),
              className:
                "inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 py-1 text-footnote font-medium text-foreground transition-colors hover:bg-muted",
            },
            h(icons.Sparkles, { size: 12 }),
            "问 Coco",
          ),
        ),
      ),
      // Main Workspace Body
      h(
        "div",
        { className: "flex min-h-0 flex-1 overflow-hidden" },
        renderRail(),
        viewMode === "calendar" ? renderCalendarView() : renderBoardView(),
        renderDetailDrawer(),
      ),
      toastMsg &&
        h(
          "div",
          {
            role: "status",
            className:
              "fixed bottom-5 right-5 z-50 rounded-xl border border-border/70 bg-popover px-3.5 py-2 text-footnote text-popover-foreground shadow-lg",
          },
          toastMsg,
        ),
    );
  };
}
