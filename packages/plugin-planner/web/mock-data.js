import { resolveLayerId } from "../contract.js";

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(dateKey) {
  const [y, m, d] = String(dateKey).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateKey, delta) {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + delta);
  return formatDateKey(dt);
}

export function getWeekStart(dateKey) {
  const dt = parseDateKey(dateKey);
  const day = dt.getDay(); // 0=Sun .. 6=Sat
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  dt.setDate(dt.getDate() + diff);
  return formatDateKey(dt);
}

export function dateKeyOf(iso) {
  if (!iso || typeof iso !== "string") return "";
  return iso.slice(0, 10);
}

export function timePartOf(iso) {
  if (!iso || typeof iso !== "string") return "";
  const match = iso.match(/[T ](\d{2}:\d{2})/);
  return match ? match[1] : "";
}

export function minutesOfTime(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function formatMinutes(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatMonthTitle(dateKey) {
  const dt = parseDateKey(dateKey);
  return `${dt.getFullYear()} 年 ${dt.getMonth() + 1} 月`;
}

export function formatShortDay(dateKey) {
  const dt = parseDateKey(dateKey);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

export function getWeekdayLabel(dateKey) {
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return names[parseDateKey(dateKey).getDay()];
}

export function diffDays(fromKey, toKey) {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function buildDateRange(startKey, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(addDays(startKey, i));
  }
  return out;
}

export function buildMiniMonthMatrix(anchorDateKey) {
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

/**
 * Seeds realistic unified ScheduleItem records anchored to real `now`,
 * covering WeCom events, deduped online meeting, recurring readonly event,
 * deadline todos (including overdue), cross-day ShotGrid task, and TAPD story.
 */
export function buildSeedItems(now = new Date()) {
  const today = formatDateKey(now);
  const syncedAt = now.toISOString();
  const dt = (dayOffset, hhmm) => `${addDays(today, dayOffset)}T${hhmm}:00`;

  return [
    {
      uri: "wecom:default:event/standup-recurring",
      source: "wecom",
      kind: "event",
      title: "每日研发晨会",
      description: "同步昨日进展、今日阻塞项与版本风险。",
      project: "个人日程",
      owner: "林泽",
      participants: ["林泽", "陈一", "周岚"],
      location: "A 座 1605",
      timeMode: "interval",
      startAt: dt(0, "09:30"),
      endAt: dt(0, "10:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      isRecurring: true,
      hasOnlineMeeting: false,
      syncedAt,
    },
    {
      uri: "wecom:default:meeting/q1-arch-review",
      source: "wecom",
      kind: "meeting",
      title: "统一日程底座架构评审",
      description: "对齐 plugin-planner 与 plugin-wecom 契约、OpenUI 卡片签名与本地 Overlay 状态。",
      project: "在线会议",
      owner: "林泽",
      participants: ["林泽", "王澄", "宋明", "赵宁"],
      location: "腾讯会议 · 在线",
      sourceUrl: "https://meeting.tencent.com/",
      timeMode: "interval",
      startAt: dt(0, "14:00"),
      endAt: dt(0, "15:30"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      isRecurring: false,
      hasOnlineMeeting: true,
      meetingJoinLabel: "Join Call",
      syncedAt,
    },
    {
      uri: "wecom:default:event/lunch-1on1",
      source: "wecom",
      kind: "event",
      title: "设计走查 1:1",
      description: "确认周甘特图泳道密度与单日看板视觉层级。",
      project: "个人日程",
      owner: "林泽",
      participants: ["林泽", "陈一"],
      location: "咖啡区",
      timeMode: "interval",
      startAt: dt(1, "11:00"),
      endAt: dt(1, "12:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      isRecurring: false,
      hasOnlineMeeting: false,
      syncedAt,
    },
    {
      uri: "wecom:default:meeting/client-sync",
      source: "wecom",
      kind: "meeting",
      title: "制作管线周例会（含远程）",
      description: "过一遍本周 ShotGrid 镜头资产交付节奏与阻塞。",
      project: "在线会议",
      owner: "王澄",
      participants: ["王澄", "林泽", "周岚", "陆离"],
      location: "会议室 B204 + 线上",
      sourceUrl: "https://meeting.tencent.com/",
      timeMode: "interval",
      startAt: dt(2, "15:00"),
      endAt: dt(2, "16:30"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      isRecurring: true,
      hasOnlineMeeting: true,
      meetingJoinLabel: "Join Call",
      syncedAt,
    },
    {
      uri: "wecom:default:todo/overdue-report",
      source: "wecom",
      kind: "todo",
      title: "补充上周版本复盘文档风险项",
      description: "整理 3 个发布回滚演练结论并 @ 测试负责人。",
      project: "企微待办",
      owner: "林泽",
      participants: ["林泽"],
      timeMode: "deadline",
      dueAt: dt(-1, "18:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      priority: "high",
      syncedAt,
    },
    {
      uri: "wecom:default:todo/api-scope-check",
      source: "wecom",
      kind: "todo",
      title: "确认企微 CLI 授权有效期与可见范围",
      description: "核对通讯录、日程、会议转写权限开关是否已勾选。",
      project: "企微待办",
      owner: "林泽",
      participants: ["林泽"],
      timeMode: "deadline",
      dueAt: dt(0, "17:30"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      priority: "medium",
      syncedAt,
    },
    {
      uri: "wecom:default:todo/next-day-note",
      source: "wecom",
      kind: "todo",
      title: "同步下周客户端内测名单",
      description: "发到测试群确认 Windows / macOS 双端人员。",
      project: "企微待办",
      owner: "林泽",
      participants: ["林泽", "赵宁"],
      timeMode: "deadline",
      dueAt: dt(2, "12:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      priority: "low",
      syncedAt,
    },
    {
      uri: "shotgrid:studio:Task/4821",
      source: "shotgrid",
      kind: "task",
      title: "SH020_Lighting 镜头渲染参数校准",
      description: "跨天 ShotGrid 任务：对齐体积光衰减参数并提交 Review。",
      project: "Project Nebula",
      code: "SG-4821",
      owner: "林泽",
      participants: ["林泽", "陆离"],
      sourceUrl: "https://shotgrid.example.com/",
      timeMode: "interval",
      startAt: dt(-1, "09:00"),
      endAt: dt(3, "18:00"),
      dueAt: dt(3, "18:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      priority: "high",
      progress: 65,
      syncedAt,
    },
    {
      uri: "tapd:workspace:story/10938",
      source: "tapd",
      kind: "task",
      title: "支持 OpenUI 日程快照历史回放",
      description: "跨天 TAPD 需求：卡片绑定 dataRef，回看旧会话不重拉实时数据。",
      project: "Coco ADE",
      code: "TAPD-10938",
      owner: "林泽",
      participants: ["林泽", "宋明"],
      sourceUrl: "https://www.tapd.cn/",
      timeMode: "interval",
      startAt: dt(0, "10:00"),
      endAt: dt(2, "18:00"),
      dueAt: dt(2, "18:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      priority: "medium",
      progress: 40,
      syncedAt,
    },
    {
      uri: "local:default:block/deep-work-morning",
      source: "local",
      kind: "event",
      title: "深度编码：甘特图组件骨架",
      description: "本地私有专注时间块（不上传任何远端平台）。",
      project: "本地专注",
      owner: "林泽",
      timeMode: "interval",
      startAt: dt(0, "10:30"),
      endAt: dt(0, "12:00"),
      timezoneId: "Asia/Shanghai",
      timezoneOffset: 28800,
      remoteStatus: "todo",
      syncedAt,
    },
  ];
}

export function mergeWithOverlays(items, overlays = {}) {
  return items.map((item) => {
    const overlay = overlays[item.uri] ?? {};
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

export function itemCoversDate(item, dateKey) {
  if (item.timeMode === "deadline") {
    return dateKeyOf(item.dueAt) === dateKey;
  }
  const start = dateKeyOf(item.startAt);
  const end = dateKeyOf(item.endAt) || start;
  return Boolean(start && start <= dateKey && dateKey <= end);
}

export function itemOverlapsRange(item, rangeStart, rangeEnd) {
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
export function getBoardItemsForDate(mergedItems, dateKey) {
  return mergedItems.filter((item) => {
    if (item.source === "wecom" && (item.kind === "event" || item.kind === "meeting")) {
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
 * WeCom events/meetings, local focus blocks, and any item assigned a `plannedSlot` on `dateKey`.
 */
export function getTimelineBlocksForDate(mergedItems, dateKey) {
  const blocks = [];
  for (const item of mergedItems) {
    if (
      (item.source === "wecom" && (item.kind === "event" || item.kind === "meeting")) ||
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
export function computeFreeSlots(blocks, options = {}) {
  const dayStart = options.dayStartMin ?? 9 * 60;
  const dayEnd = options.dayEndMin ?? 19 * 60;
  const minDuration = options.minDurationMin ?? 30;
  const intervals = blocks
    .map((b) => [Math.max(dayStart, b.startMin), Math.min(dayEnd, b.endMin)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);

  const merged = [];
  for (const [s, e] of intervals) {
    if (merged.length === 0 || s > merged[merged.length - 1][1]) {
      merged.push([s, e]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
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
export function computeUpNext(mergedItems, todayKey, limit = 4) {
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

export function isOverdue(item, todayKey) {
  if (item.effectiveStatus === "done") return false;
  if (item.timeMode === "deadline") {
    const due = dateKeyOf(item.dueAt);
    return Boolean(due && due < todayKey);
  }
  return false;
}

export function computeCrossDayLabel(item, dateKey) {
  if (item.timeMode !== "interval") return "";
  const start = dateKeyOf(item.startAt);
  const end = dateKeyOf(item.endAt);
  if (!start || !end || start === end) return "";
  const total = diffDays(start, end) + 1;
  const current = Math.min(total, Math.max(1, diffDays(start, dateKey) + 1));
  return `D${current}/${total}`;
}
