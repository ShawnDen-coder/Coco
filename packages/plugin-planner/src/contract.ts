export const PLUGIN_NAME = "studio.planner";
export const PLUGIN_VERSION = "0.1.0";

export const OP_SNAPSHOT = "studio.planner.snapshot";
export const OP_SET_OVERLAY = "studio.planner.set_overlay";
export const OP_RESET_OVERLAYS = "studio.planner.reset_overlays";

export const PLANNER_BLOCK_LANG = "planner-card";

/**
 * Visual metadata for each unified calendar layer.
 * Used by both the rail visibility checkboxes and event chips.
 */
export const PLANNER_LAYERS = [
  {
    id: "calendar_event",
    source: "calendar",
    kind: "event",
    label: "外部日程",
    shortLabel: "日程",
    color: "#3b82f6",
    tint: "rgba(59, 130, 246, 0.14)",
    border: "rgba(59, 130, 246, 0.36)",
  },
  {
    id: "calendar_meeting",
    source: "calendar",
    kind: "meeting",
    label: "在线会议",
    shortLabel: "会议",
    color: "#8b5cf6",
    tint: "rgba(139, 92, 246, 0.14)",
    border: "rgba(139, 92, 246, 0.38)",
  },
  {
    id: "calendar_todo",
    source: "calendar",
    kind: "todo",
    label: "外部待办",
    shortLabel: "待办",
    color: "#f59e0b",
    tint: "rgba(245, 158, 11, 0.14)",
    border: "rgba(245, 158, 11, 0.38)",
  },
  {
    id: "shotgrid_task",
    source: "shotgrid",
    kind: "task",
    label: "ShotGrid 任务",
    shortLabel: "SG",
    color: "#10b981",
    tint: "rgba(16, 185, 129, 0.14)",
    border: "rgba(16, 185, 129, 0.38)",
  },
  {
    id: "tracker_task",
    source: "tracker",
    kind: "task",
    label: "Tracker 需求",
    shortLabel: "TRK",
    color: "#06b6d4",
    tint: "rgba(6, 182, 212, 0.14)",
    border: "rgba(6, 182, 212, 0.38)",
  },
  {
    id: "local_block",
    source: "local",
    kind: "event",
    label: "本地专注块",
    shortLabel: "专注",
    color: "#64748b",
    tint: "rgba(100, 116, 139, 0.16)",
    border: "rgba(100, 116, 139, 0.4)",
  },
] as const;

export function resolveLayerId(item: ScheduleItem) {
  if (!item) return "local_block";
  if (item.source === "calendar" && item.kind === "meeting") return "calendar_meeting";
  if (item.source === "calendar" && item.kind === "todo") return "calendar_todo";
  if (item.source === "calendar") return "calendar_event";
  if (item.source === "shotgrid") return "shotgrid_task";
  if (item.source === "tracker") return "tracker_task";
  return "local_block";
}

export function getLayerMeta(layerId: string) {
  return PLANNER_LAYERS.find((l) => l.id === layerId) ?? PLANNER_LAYERS.at(-1) ?? PLANNER_LAYERS[0];
}

/**
 * Shared composable OpenUI component catalog (strict positional arguments).
 */
export const PLANNER_OPENUI_COMPONENTS = [
  {
    name: "PlannerAgenda",
    group: "日程概览",
    description:
      "展示指定日期的硬时间轴（日程、会议与已排专注块）以及自动计算的剩余空闲时段。用户问“今天有什么安排”或“下午什么时候有空”时使用。",
    args: [
      { name: "title", type: "string", required: true, description: "卡片标题" },
      { name: "date", type: "string", description: "YYYY-MM-DD，默认今天" },
      { name: "showFreeSlots", type: "boolean", description: "是否高亮空闲专注时段，默认 true" },
    ],
    example: [
      'root = Card("今日时间轴", null, [], null, null, [agenda])',
      'agenda = PlannerAgenda("今日安排", null, true)',
    ].join("\n"),
  },
  {
    name: "PlannerBoard",
    group: "待办看板",
    description:
      "精简版单日待办看板（待开始 / 进行中 / 已完成），支持零 LLM 成本直接切换本地 Overlay 状态。用户问“今天要做什么任务”时使用。",
    args: [
      { name: "title", type: "string", required: true, description: "卡片标题" },
      { name: "date", type: "string", description: "YYYY-MM-DD，默认今天" },
      { name: "filterStatus", type: "string", description: "可选：todo / doing / done" },
    ],
    example: [
      'root = Card("今日看板", null, [], null, null, [board])',
      'board = PlannerBoard("今日任务", null, null)',
    ].join("\n"),
  },
  {
    name: "PlannerGantt",
    group: "甘特排期",
    description:
      "迷你周/双周甘特时间轴，按项目与数据源展示跨天任务进度与日程时间块。用户问“这周排期怎么样”时使用。",
    args: [
      { name: "title", type: "string", required: true, description: "卡片标题" },
      { name: "startDate", type: "string", description: "YYYY-MM-DD，默认本周一" },
      { name: "days", type: "number", description: "展示天数，默认 7，支持 7 或 14" },
    ],
    example: [
      'root = Card("本周排期", null, [], null, null, [gantt])',
      'gantt = PlannerGantt("本周时间轴", null, 7)',
    ].join("\n"),
  },
  {
    name: "PlannerSlotPicker",
    group: "排期建议",
    description:
      "专注时段候选选择器：为指定待办/任务推荐今日空闲时段，点选即写入本地 plannedSlot 并实时同步到工作台。",
    args: [
      { name: "title", type: "string", required: true, description: "卡片标题" },
      { name: "targetUri", type: "string", required: true, description: "目标任务 CanonicalUri" },
      { name: "date", type: "string", description: "YYYY-MM-DD，默认今天" },
    ],
    example: [
      'root = Card("安排专注时段", null, [], null, null, [picker])',
      'picker = PlannerSlotPicker("选择今日时段", "calendar:default:todo/demo-1", null)',
    ].join("\n"),
  },
];

export type PlannerUri = `${string}:${string}:${string}/${string}`;
export type Status = "todo" | "doing" | "done";
export interface ScheduleItem {
  uri: PlannerUri;
  source: "calendar" | "local" | "shotgrid" | "tracker";
  kind: "meeting" | "todo" | "event" | "task";
  title: string;
  description?: string;
  project?: string;
  owner?: string;
  participants?: string[];
  location?: string;
  sourceUrl?: string;
  timeMode: "deadline" | "interval";
  dueAt?: string;
  startAt?: string;
  endAt?: string;
  timezoneId: string;
  timezoneOffset: number;
  remoteStatus: Status;
  isRecurring?: boolean;
  hasOnlineMeeting?: boolean;
  meetingJoinLabel?: string;
  priority?: "urgent" | "high" | "medium" | "low";
  progress?: number;
  code?: string;
  syncedAt: string;
}
export interface OverlayPatch {
  localStatus?: Status;
  pinned?: boolean;
  plannedSlot?: { startAt: string; endAt: string } | null;
}
export type Overlay = OverlayPatch & { uri: PlannerUri; updatedAt: string };
export type Overlays = Record<string, Overlay>;
export interface PlannerCalls {
  [OP_SNAPSHOT]: {
    input: { startDate?: string; endDate?: string };
    output: { items: ScheduleItem[]; overlays: Overlays; syncedAt: string; mode: "demo_readonly" };
  };
  [OP_SET_OVERLAY]: {
    input: { uri: PlannerUri; patch: OverlayPatch; legacy?: boolean };
    output: Overlay;
  };
  [OP_RESET_OVERLAYS]: { input: Record<string, never>; output: { cleared: boolean } };
}

export function pad2(n: number) {
  return String(n).padStart(2, "0");
}

export function formatDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(dateKey: string) {
  const [y = NaN, m, d] = String(dateKey).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateKey: string, delta: number) {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + delta);
  return formatDateKey(dt);
}

/**
 * Seeds realistic unified ScheduleItem records anchored to real `now`,
 * covering calendar events, deduped online meeting, recurring readonly event,
 * deadline todos (including overdue), cross-day ShotGrid task, and tracker story.
 */
export function buildSeedItems(now = new Date()): ScheduleItem[] {
  const today = formatDateKey(now);
  const syncedAt = now.toISOString();
  const dt = (dayOffset: number, hhmm: string) => `${addDays(today, dayOffset)}T${hhmm}:00`;

  return [
    {
      uri: "calendar:default:event/standup-recurring",
      source: "calendar",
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
      uri: "calendar:default:meeting/q1-arch-review",
      source: "calendar",
      kind: "meeting",
      title: "统一日程底座架构评审",
      description: "对齐 plugin-planner 与日历契约、OpenUI 卡片签名与本地 Overlay 状态。",
      project: "在线会议",
      owner: "林泽",
      participants: ["林泽", "王澄", "宋明", "赵宁"],
      location: "在线会议室",
      sourceUrl: "https://meet.example.com/",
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
      uri: "calendar:default:event/lunch-1on1",
      source: "calendar",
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
      uri: "calendar:default:meeting/client-sync",
      source: "calendar",
      kind: "meeting",
      title: "制作管线周例会（含远程）",
      description: "过一遍本周 ShotGrid 镜头资产交付节奏与阻塞。",
      project: "在线会议",
      owner: "王澄",
      participants: ["王澄", "林泽", "周岚", "陆离"],
      location: "会议室 B204 + 线上",
      sourceUrl: "https://meet.example.com/",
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
      uri: "calendar:default:todo/overdue-report",
      source: "calendar",
      kind: "todo",
      title: "补充上周版本复盘文档风险项",
      description: "整理 3 个发布回滚演练结论并 @ 测试负责人。",
      project: "外部待办",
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
      uri: "calendar:default:todo/api-scope-check",
      source: "calendar",
      kind: "todo",
      title: "确认日历 CLI 授权有效期与可见范围",
      description: "核对通讯录、日程、会议转写权限开关是否已勾选。",
      project: "外部待办",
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
      uri: "calendar:default:todo/next-day-note",
      source: "calendar",
      kind: "todo",
      title: "同步下周客户端内测名单",
      description: "发到测试群确认 Windows / macOS 双端人员。",
      project: "外部待办",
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
      uri: "tracker:workspace:story/10938",
      source: "tracker",
      kind: "task",
      title: "支持 OpenUI 日程快照历史回放",
      description: "跨天需求任务：卡片绑定 dataRef，回看旧会话不重拉实时数据。",
      project: "Coco ADE",
      code: "TRK-10938",
      owner: "林泽",
      participants: ["林泽", "宋明"],
      sourceUrl: "https://tracker.example.com/",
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
