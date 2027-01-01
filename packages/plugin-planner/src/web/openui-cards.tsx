import { getLayerMeta } from "../contract.js";
import {
  buildDateRange,
  computeCrossDayLabel,
  computeFreeSlots,
  formatDateKey,
  formatShortDay,
  getBoardItemsForDate,
  getTimelineBlocksForDate,
  getWeekdayLabel,
  getWeekStart,
  itemCoversDate,
  timePartOf,
} from "./mock-data.js";
import { usePlannerStore } from "./store.js";
import type { Host, PlannerCardProps, ReactApi } from "./types.js";

export function createPlannerOpenUICards(
  React: ReactApi,
  invokeOperation: Host["invokeOperation"],
) {
  function AgendaCard({ title, date, showFreeSlots = true }: PlannerCardProps) {
    const store = usePlannerStore(React, invokeOperation);
    const targetDate = date || formatDateKey(new Date());
    const blocks = React.useMemo(
      () => getTimelineBlocksForDate(store.items, targetDate),
      [store.items, targetDate],
    );
    const freeSlots = React.useMemo(() => computeFreeSlots(blocks), [blocks]);

    return (
      <div className="coco-surface-card flex flex-col gap-2 rounded-2xl border border-border/60 p-3.5 text-footnote">
        {store.error && (
          <div role="alert">
            {store.error}
            <button type="button" onClick={() => void store.refresh()}>
              刷新
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">{title || "今日时间轴"}</span>
          <span className="font-mono text-caption text-muted-foreground">{`${targetDate} · ${blocks.length} 块`}</span>
        </div>
        {blocks.length === 0 ? (
          <div className="text-muted-foreground">当天无固定日程或会议</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {blocks.map((b) => {
              const meta = getLayerMeta(b.layerId);
              return (
                <div
                  key={b.uri}
                  style={{
                    borderLeftColor: meta.color,
                    borderLeftWidth: "3px",
                    backgroundColor: meta.tint,
                  }}
                  className="flex items-center justify-between rounded-lg px-2.5 py-1.5"
                >
                  <span className="truncate font-medium text-foreground">{b.title}</span>
                  <span
                    className="ml-2 shrink-0 font-mono text-caption"
                    style={{ color: meta.color }}
                  >{`${b.startTime}-${b.endTime}`}</span>
                </div>
              );
            })}
          </div>
        )}
        {showFreeSlots && freeSlots.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1.5 border-t border-border/40 pt-2">
            {freeSlots.map((slot) => (
              <span
                key={`${slot.startTime}-${slot.endTime}`}
                className="rounded-md border border-dashed border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-caption text-emerald-500"
              >{`空闲 ${slot.startTime}-${slot.endTime} (${slot.durationMin}m)`}</span>
            ))}
          </div>
        )}
      </div>
    );
  }

  function BoardCard({ title, date, filterStatus }: PlannerCardProps) {
    const store = usePlannerStore(React, invokeOperation);
    const targetDate = date || formatDateKey(new Date());
    const items = React.useMemo(() => {
      const list = getBoardItemsForDate(store.items, targetDate);
      return filterStatus ? list.filter((i) => i.effectiveStatus === filterStatus) : list;
    }, [store.items, targetDate, filterStatus]);

    return (
      <div className="coco-surface-card flex flex-col gap-2 rounded-2xl border border-border/60 p-3.5 text-footnote">
        {store.error && (
          <div role="alert">
            {store.error}
            <button type="button" onClick={() => void store.refresh()}>
              刷新
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">{title || "今日看板"}</span>
          <span className="text-caption text-muted-foreground">{`${items.length} 项 · 零远端回写`}</span>
        </div>
        {items.length === 0 ? (
          <div className="text-muted-foreground">暂无匹配任务</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item) => {
              const meta = getLayerMeta(item.layerId);
              const cross = computeCrossDayLabel(item, targetDate);
              return (
                <div
                  key={item.uri}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/60 px-2.5 py-1.5"
                  style={{ borderLeftColor: meta.color, borderLeftWidth: "3px" }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={
                        "truncate font-medium " +
                        (item.effectiveStatus === "done"
                          ? "line-through text-muted-foreground"
                          : "text-foreground")
                      }
                    >
                      {item.title}
                    </div>
                    <div className="text-caption text-muted-foreground">{`${meta.shortLabel}${cross ? ` · 跨天 ${cross}` : ""}`}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(["todo", "doing", "done"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => store.updateOverlay(item.uri, { localStatus: st })}
                        className={
                          "rounded border px-1.5 py-0.5 text-caption transition " +
                          (item.effectiveStatus === st
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border/60 text-muted-foreground hover:bg-muted")
                        }
                      >
                        {st === "todo" ? "待" : st === "doing" ? "中" : "完"}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function GanttCard({ title, startDate, days = 7 }: PlannerCardProps) {
    const store = usePlannerStore(React, invokeOperation);
    const start = startDate || getWeekStart(formatDateKey(new Date()));
    const span = days === 14 ? 14 : 7;
    const dateKeys = React.useMemo(() => buildDateRange(start, span), [start, span]);

    return (
      <div className="coco-surface-card flex flex-col gap-2 rounded-2xl border border-border/60 p-3.5 text-footnote">
        {store.error && (
          <div role="alert">
            {store.error}
            <button type="button" onClick={() => void store.refresh()}>
              刷新
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">{title || "本周排期"}</span>
          <span className="font-mono text-caption text-muted-foreground">{`${formatShortDay(start)} - ${formatShortDay(dateKeys.at(-1) ?? start)}`}</span>
        </div>
        <div className="overflow-x-auto">
          <div
            className="grid min-w-[460px] gap-1"
            style={{ gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` }}
          >
            {dateKeys.map((dk) => {
              const count = store.items.filter((i) => itemCoversDate(i, dk)).length;
              return (
                <div key={dk} className="rounded-lg border border-border/40 bg-background/40 p-1.5">
                  <div className="text-caption text-muted-foreground">{`${getWeekdayLabel(dk)} ${formatShortDay(dk)}`}</div>
                  <div className="mt-1 font-mono text-headline font-semibold text-foreground">
                    {count}
                  </div>
                  <div className="text-caption text-muted-foreground">项</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  function SlotPickerCard({ title, targetUri, date }: PlannerCardProps) {
    const store = usePlannerStore(React, invokeOperation);
    const targetDate = date || formatDateKey(new Date());
    const target = store.items.find((i) => i.uri === targetUri) ?? null;
    const blocks = React.useMemo(
      () => getTimelineBlocksForDate(store.items, targetDate),
      [store.items, targetDate],
    );
    const freeSlots = React.useMemo(() => computeFreeSlots(blocks), [blocks]);

    return (
      <div className="coco-surface-card flex flex-col gap-2 rounded-2xl border border-border/60 p-3.5 text-footnote">
        {store.error && (
          <div role="alert">
            {store.error}
            <button type="button" onClick={() => void store.refresh()}>
              刷新
            </button>
          </div>
        )}
        <div className="font-semibold text-foreground">{title || "选择今日专注时段"}</div>
        {target ? (
          <div className="text-muted-foreground">{`目标任务：${target.title}`}</div>
        ) : (
          <div className="text-muted-foreground">未找到目标任务</div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {freeSlots.map((slot) => {
            const active =
              target?.plannedSlot &&
              timePartOf(target.plannedSlot.startAt) === slot.startTime &&
              timePartOf(target.plannedSlot.endAt) === slot.endTime;
            return (
              <button
                key={`${slot.startTime}-${slot.endTime}`}
                type="button"
                disabled={!target}
                onClick={() =>
                  target &&
                  store.updateOverlay(target.uri, {
                    plannedSlot: {
                      startAt: `${targetDate}T${slot.startTime}:00`,
                      endAt: `${targetDate}T${slot.endTime}:00`,
                    },
                    localStatus: "doing",
                  })
                }
                className={
                  "rounded-md border px-2.5 py-1 font-mono text-caption transition " +
                  (active
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-500"
                    : "border-emerald-500/40 bg-emerald-500/5 text-emerald-500 hover:bg-emerald-500/15")
                }
              >{`${slot.startTime}-${slot.endTime} (${slot.durationMin}m)`}</button>
            );
          })}
        </div>
      </div>
    );
  }

  return { AgendaCard, BoardCard, GanttCard, SlotPickerCard };
}
