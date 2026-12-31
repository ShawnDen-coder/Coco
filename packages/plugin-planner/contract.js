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
    id: "wecom_event",
    source: "wecom",
    kind: "event",
    label: "企微日程",
    shortLabel: "日程",
    color: "#3b82f6",
    tint: "rgba(59, 130, 246, 0.14)",
    border: "rgba(59, 130, 246, 0.36)",
  },
  {
    id: "wecom_meeting",
    source: "wecom",
    kind: "meeting",
    label: "企微会议",
    shortLabel: "会议",
    color: "#8b5cf6",
    tint: "rgba(139, 92, 246, 0.14)",
    border: "rgba(139, 92, 246, 0.38)",
  },
  {
    id: "wecom_todo",
    source: "wecom",
    kind: "todo",
    label: "企微待办",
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
    id: "tapd_task",
    source: "tapd",
    kind: "task",
    label: "TAPD 需求",
    shortLabel: "TAPD",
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
];

export function resolveLayerId(item) {
  if (!item) return "local_block";
  if (item.source === "wecom" && item.kind === "meeting") return "wecom_meeting";
  if (item.source === "wecom" && item.kind === "todo") return "wecom_todo";
  if (item.source === "wecom") return "wecom_event";
  if (item.source === "shotgrid") return "shotgrid_task";
  if (item.source === "tapd") return "tapd_task";
  return "local_block";
}

export function getLayerMeta(layerId) {
  return PLANNER_LAYERS.find((l) => l.id === layerId) ?? PLANNER_LAYERS[PLANNER_LAYERS.length - 1];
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
      'picker = PlannerSlotPicker("选择今日时段", "wecom:default:todo/demo-1", null)',
    ].join("\n"),
  },
];
