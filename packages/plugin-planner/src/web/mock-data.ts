import {
  addDays,
  formatDateKey,
  type OverlayPatch,
  type Overlays,
  pad2,
  parseDateKey,
  resolveLayerId,
  type ScheduleItem,
} from "../contract.js";

export { addDays, buildSeedItems, formatDateKey, parseDateKey } from "../contract.js";

export type PlannerItem = ReturnType<typeof mergeWithOverlays>[number];
export type FreeSlot = ReturnType<typeof computeFreeSlots>[number];

export function getWeekStart(dateKey: string) {
  const dt = parseDateKey(dateKey);
  const day = dt.getDay(); // 0=Sun .. 6=Sat
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  dt.setDate(dt.getDate() + diff);
  return formatDateKey(dt);
}

export function dateKeyOf(iso?: string) {
  if (!iso || typeof iso !== "string") return "";
  return iso.slice(0, 10);
}

export function timePartOf(iso?: string) {
  if (!iso || typeof iso !== "string") return "";
  const match = iso.match(/[T ](\d{2}:\d{2})/);
  return match?.[1] ?? "";
}

export function minutesOfTime(hhmm: string) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function formatMinutes(total: number) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatMonthTitle(dateKey: string) {
  const dt = parseDateKey(dateKey);
  return `${dt.getFullYear()} 年 ${dt.getMonth() + 1} 月`;
}

export function formatShortDay(dateKey: string) {
  const dt = parseDateKey(dateKey);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

export function getWeekdayLabel(dateKey: string) {
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return names[parseDateKey(dateKey).getDay()];
}

export function diffDays(fromKey: string, toKey: string) {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function buildDateRange(startKey: string, count: number) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(addDays(startKey, i));
  }
  return out;
}

export function buildMiniMonthMatrix(anchorDateKey: string) {
  const anchor = parseDateKey(anchorDateKey);
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const startKey = getWeekStart(formatDateKey(first));
  const weeks = [];
  for (let w = 0; w < 6; w += 1) {
    const days = [];
    for (let d = 0; d < 7; d += 1) {
      const key = addDays(startKey, w * 7 + d);
      const dt = parseDateKey(key);
      days.push({
        dateKey: key,
        day: dt.getDate(),
        inMonth: dt.getMonth() === anchor.getMonth(),
      });
    }
    weeks.push(days);
  }
  return weeks;
}

export function mergeWithOverlays(items: ScheduleItem[], overlays: Overlays = {}) {
  return items.map((item) => {
    const overlay: OverlayPatch = overlays[item.uri] ?? {};
    const effectiveStatus = overlay.localStatus ?? item.remoteStatus ?? "todo";
    return {
      ...item,
      layerId: resolveLayerId(item),
      overlay,
      effectiveStatus,
      pinned: Boolean(overlay.pinned),
      plannedSlot: overlay.plannedSlot ?? null,
    };
  });
}

export function itemCoversDate(item: PlannerItem, dateKey: string) {
  if (item.timeMode === "deadline") {
    return dateKeyOf(item.dueAt) === dateKey;
  }
  const start = dateKeyOf(item.startAt);
  const end = dateKeyOf(item.endAt) || start;
  return Boolean(start && start <= dateKey && dateKey <= end);
}

export function itemOverlapsRange(item: PlannerItem, rangeStart: string, rangeEnd: string) {
  if (item.timeMode === "deadline") {
    const d = dateKeyOf(item.dueAt);
    return Boolean(d && d >= rangeStart && d <= rangeEnd);
  }
  const start = dateKeyOf(item.startAt);
  const end = dateKeyOf(item.endAt) || start;
  return Boolean(start && end >= rangeStart && start <= rangeEnd);
}

/**
 * Confirmed product rule:
 * - Cross-day interval tasks appear on today's board whenever `startAt <= today <= endAt`.
 * - Deadline items due today or overdue appear automatically.
 * - Pinned items or items with a `plannedSlot` on `dateKey` appear automatically.
 */
export function getBoardItemsForDate(mergedItems: PlannerItem[], dateKey: string) {
  return mergedItems.filter((item) => {
    if (item.source === "calendar" && (item.kind === "event" || item.kind === "meeting")) {
      return Boolean(item.pinned || dateKeyOf(item.plannedSlot?.startAt) === dateKey);
    }
    if (item.source === "local" && item.kind === "event") {
      return false;
    }
    if (item.pinned) return true;
    if (dateKeyOf(item.plannedSlot?.startAt) === dateKey) return true;
    if (item.timeMode === "deadline") {
      const due = dateKeyOf(item.dueAt);
      return Boolean(due && due <= dateKey);
    }
    const start = dateKeyOf(item.startAt);
    const end = dateKeyOf(item.endAt) || start;
    return Boolean(start && start <= dateKey && dateKey <= end);
  });
}

/**
 * Returns hard time-blocking intervals occupying `dateKey`:
 * Calendar events/meetings, local focus blocks, and any item assigned a `plannedSlot` on `dateKey`.
 */
export function getTimelineBlocksForDate(mergedItems: PlannerItem[], dateKey: string) {
  const blocks = [];
  for (const item of mergedItems) {
    if (
      (item.source === "calendar" && (item.kind === "event" || item.kind === "meeting")) ||
      (item.source === "local" && item.kind === "event")
    ) {
      if (dateKeyOf(item.startAt) === dateKey && dateKeyOf(item.endAt) === dateKey) {
        const startTime = timePartOf(item.startAt);
        const endTime = timePartOf(item.endAt);
        blocks.push({
          uri: item.uri,
          title: item.title,
          layerId: item.layerId,
          startTime,
          endTime,
          startMin: minutesOfTime(startTime),
          endMin: minutesOfTime(endTime),
          isPlannedSlot: false,
          item,
        });
      }
      continue;
    }
    if (item.plannedSlot && dateKeyOf(item.plannedSlot.startAt) === dateKey) {
      const startTime = timePartOf(item.plannedSlot.startAt);
      const endTime = timePartOf(item.plannedSlot.endAt);
      blocks.push({
        uri: `${item.uri}#slot`,
        title: item.title,
        layerId: item.layerId,
        startTime,
        endTime,
        startMin: minutesOfTime(startTime),
        endMin: minutesOfTime(endTime),
        isPlannedSlot: true,
        item,
      });
    }
  }
  blocks.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  return blocks;
}

/**
 * Computes free focus slots within work hours (09:00 - 19:00) >= minDurationMinutes.
 */
export function computeFreeSlots(
  blocks: { startMin: number; endMin: number }[],
  options: { dayStartMin?: number; dayEndMin?: number; minDurationMin?: number } = {},
) {
  const dayStart = options.dayStartMin ?? 9 * 60;
  const dayEnd = options.dayEndMin ?? 19 * 60;
  const minDuration = options.minDurationMin ?? 30;
  const intervals = blocks
    .map((b): [number, number] => [Math.max(dayStart, b.startMin), Math.min(dayEnd, b.endMin)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const [s, e] of intervals) {
    const last = merged.at(-1);
    if (!last || s > last[1]) {
      merged.push([s, e]);
    } else {
      last[1] = Math.max(last[1], e);
    }
  }

  const slots = [];
  let cursor = dayStart;
  for (const [s, e] of merged) {
    if (s - cursor >= minDuration) {
      slots.push({
        startMin: cursor,
        endMin: s,
        startTime: formatMinutes(cursor),
        endTime: formatMinutes(s),
        durationMin: s - cursor,
      });
    }
    cursor = Math.max(cursor, e);
  }
  if (dayEnd - cursor >= minDuration) {
    slots.push({
      startMin: cursor,
      endMin: dayEnd,
      startTime: formatMinutes(cursor),
      endTime: formatMinutes(dayEnd),
      durationMin: dayEnd - cursor,
    });
  }
  return slots;
}

/**
 * Up Next rail list: next N upcoming timed events/meetings or deadline todos from real `today`.
 */
export function computeUpNext(mergedItems: PlannerItem[], todayKey: string, limit = 4) {
  return mergedItems
    .filter((item) => item.effectiveStatus !== "done")
    .filter((item) => {
      if (item.timeMode === "deadline") {
        return dateKeyOf(item.dueAt) >= todayKey;
      }
      return dateKeyOf(item.startAt) >= todayKey;
    })
    .sort((a, b) => {
      const ka = a.timeMode === "deadline" ? a.dueAt || "" : a.startAt || "";
      const kb = b.timeMode === "deadline" ? b.dueAt || "" : b.startAt || "";
      return ka.localeCompare(kb);
    })
    .slice(0, limit);
}

export function isOverdue(item: PlannerItem, todayKey: string) {
  if (item.effectiveStatus === "done") return false;
  if (item.timeMode === "deadline") {
    const due = dateKeyOf(item.dueAt);
    return Boolean(due && due < todayKey);
  }
  return false;
}

export function computeCrossDayLabel(item: PlannerItem, dateKey: string) {
  if (item.timeMode !== "interval") return "";
  const start = dateKeyOf(item.startAt);
  const end = dateKeyOf(item.endAt);
  if (!start || !end || start === end) return "";
  const total = diffDays(start, end) + 1;
  const current = Math.min(total, Math.max(1, diffDays(start, dateKey) + 1));
  return `D${current}/${total}`;
}
