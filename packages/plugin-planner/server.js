import {
  OP_RESET_OVERLAYS,
  OP_SET_OVERLAY,
  OP_SNAPSHOT,
  PLANNER_OPENUI_COMPONENTS,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";
import { buildSeedItems } from "./web/mock-data.js";

function objectSchema(validate) {
  return {
    safeParse(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { success: false, error: { message: "Expected an object" } };
      }
      const res = validate(value);
      return res.ok
        ? { success: true, data: res.data }
        : { success: false, error: { message: res.message } };
    },
  };
}

const SnapshotInput = objectSchema((raw) => ({
  ok: true,
  data: {
    startDate: typeof raw.startDate === "string" ? raw.startDate : undefined,
    endDate: typeof raw.endDate === "string" ? raw.endDate : undefined,
  },
}));

const SetOverlayInput = objectSchema((raw) => {
  if (typeof raw.uri !== "string" || !raw.uri.trim()) {
    return { ok: false, message: "uri is required" };
  }
  const patch = raw.patch && typeof raw.patch === "object" ? raw.patch : {};
  return { ok: true, data: { uri: raw.uri.trim(), patch } };
});

const EmptyInput = objectSchema(() => ({ ok: true, data: {} }));

function emptyPreview(uri) {
  return {
    targetUris: [uri],
    preimageHash: "local-overlay",
    diffs: [],
    affectedRows: 1,
  };
}

/**
 * Phase 1 server facet:
 * - Zero remote writeback (all sources are read-only snapshots).
 * - Maintains local overlays in-memory (ready to upgrade to SQLite in `builder.stateDir`).
 */
export function createPlannerServerFacet(options = {}) {
  const now = options.now ?? (() => new Date());
  const overlays = new Map();

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      for (const spec of PLANNER_OPENUI_COMPONENTS) {
        builder.openuiComponent?.(spec);
      }

      builder.operation({
        operationId: OP_SNAPSHOT,
        description: "读取统一日程快照（含演示数据源与本地 Overlay 叠加状态，纯只读）。",
        system: "planner",
        declaredRiskLevel: "read",
        hasWrites: false,
        inputSchema: SnapshotInput,
        async preview() {
          return emptyPreview("local:default:snapshot/planner");
        },
        async execute() {
          const items = buildSeedItems(now());
          return {
            outcome: "confirmed",
            data: {
              items,
              overlays: Object.fromEntries(overlays.entries()),
              syncedAt: now().toISOString(),
              mode: "demo_readonly",
            },
          };
        },
      });

      builder.operation({
        operationId: OP_SET_OVERLAY,
        description: "更新本地 Overlay 状态（Todo/Doing/Done、plannedSlot、pinned），不回写远端。",
        system: "planner",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: SetOverlayInput,
        async preview(input) {
          return emptyPreview(input.uri);
        },
        async execute(input) {
          const prev = overlays.get(input.uri) ?? { uri: input.uri };
          const next = {
            ...prev,
            ...input.patch,
            uri: input.uri,
            updatedAt: now().toISOString(),
          };
          overlays.set(input.uri, next);
          return { outcome: "confirmed", data: next };
        },
      });

      builder.operation({
        operationId: OP_RESET_OVERLAYS,
        description: "清空本地 Overlay 演示状态。",
        system: "planner",
        declaredRiskLevel: "draft_write",
        hasWrites: true,
        inputSchema: EmptyInput,
        async preview() {
          return emptyPreview("local:default:overlays/all");
        },
        async execute() {
          overlays.clear();
          return { outcome: "confirmed", data: { cleared: true } };
        },
      });
    },
  };
}

export const serverFacet = createPlannerServerFacet();
export default serverFacet;
