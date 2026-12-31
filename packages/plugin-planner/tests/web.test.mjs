import assert from "node:assert/strict";
import test from "node:test";
import { OP_SET_OVERLAY, OP_SNAPSHOT, PLANNER_BLOCK_LANG, PLUGIN_NAME } from "../dist/contract.js";
import { createPlannerServerFacet } from "../dist/server.js";
import {
  buildSeedItems,
  computeFreeSlots,
  formatDateKey,
  getBoardItemsForDate,
  getTimelineBlocksForDate,
  isOverdue,
  mergeWithOverlays,
} from "../dist/web/mock-data.js";
import { webFacet } from "../dist/web.js";

test("cross-day tasks with startAt <= today <= endAt appear on today's board", () => {
  const now = new Date(2026, 11, 31, 10, 0, 0);
  const today = formatDateKey(now);
  const merged = mergeWithOverlays(buildSeedItems(now), {});
  const board = getBoardItemsForDate(merged, today);
  const uris = board.map((i) => i.uri);

  assert.ok(uris.includes("shotgrid:studio:Task/4821"), "cross-day ShotGrid task must appear");
  assert.ok(uris.includes("tracker:workspace:story/10938"), "cross-day tracker story must appear");
  assert.ok(
    uris.includes("calendar:default:todo/api-scope-check"),
    "today deadline todo must appear",
  );
  assert.ok(uris.includes("calendar:default:todo/overdue-report"), "overdue todo must appear");
  assert.ok(
    !uris.includes("calendar:default:meeting/q1-arch-review"),
    "unpinned calendar meeting stays on timeline, not kanban",
  );
  assert.ok(
    !uris.includes("calendar:default:todo/next-day-note"),
    "future deadline todo should not appear on today's board",
  );

  const overdueItem = board.find((i) => i.uri === "calendar:default:todo/overdue-report");
  assert.equal(isOverdue(overdueItem, today), true);
});

test("computeFreeSlots returns remaining focus intervals >= 30 minutes", () => {
  const now = new Date(2026, 11, 31, 10, 0, 0);
  const today = formatDateKey(now);
  const merged = mergeWithOverlays(buildSeedItems(now), {});
  const blocks = getTimelineBlocksForDate(merged, today);
  const free = computeFreeSlots(blocks, { minDurationMin: 30 });

  assert.deepEqual(
    free.map((s) => `${s.startTime}-${s.endTime}`),
    ["09:00-09:30", "10:00-10:30", "12:00-14:00", "15:30-19:00"],
  );
});

test("local overlays override status and pin without mutating remote seed items", () => {
  const now = new Date(2026, 11, 31, 10, 0, 0);
  const today = formatDateKey(now);
  const raw = buildSeedItems(now);
  const merged = mergeWithOverlays(raw, {
    "shotgrid:studio:Task/4821": { localStatus: "doing" },
    "calendar:default:todo/next-day-note": { pinned: true },
  });

  const sg = merged.find((i) => i.uri === "shotgrid:studio:Task/4821");
  assert.equal(sg.remoteStatus, "todo");
  assert.equal(sg.effectiveStatus, "doing");

  const board = getBoardItemsForDate(merged, today);
  assert.ok(board.some((i) => i.uri === "calendar:default:todo/next-day-note"));
});

test("webFacet declares sidebarNavItem, blockRenderer, and 4 OpenUI components", () => {
  const navItems = [];
  const blockLangs = [];
  const openuiNames = [];

  const builder = {
    sidebarNavItem: (item) => navItems.push(item),
    blockRenderer: (lang) => blockLangs.push(lang),
    openuiComponent: (comp) => openuiNames.push(comp.name),
  };
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (v) => [typeof v === "function" ? v() : v, () => {}],
    useMemo: (fn) => fn(),
    useEffect: () => {},
    useCallback: (fn) => fn,
  };
  const fakeZ = {
    object: (shape) => ({ shape }),
    string: () => ({ nullable: () => ({ optional: () => ({}) }), optional: () => ({}) }),
    boolean: () => ({ nullable: () => ({ optional: () => ({}) }), optional: () => ({}) }),
    number: () => ({ nullable: () => ({ optional: () => ({}) }), optional: () => ({}) }),
  };

  webFacet.declare(builder, {
    React: fakeReact,
    openui: {
      defineComponent: (def) => def,
      z: fakeZ,
    },
  });

  assert.equal(navItems.length, 1);
  assert.equal(navItems[0].id, "planner");
  assert.equal(navItems[0].ownerId, PLUGIN_NAME);
  assert.deepEqual(blockLangs, [PLANNER_BLOCK_LANG]);
  assert.deepEqual(openuiNames, [
    "PlannerAgenda",
    "PlannerBoard",
    "PlannerGantt",
    "PlannerSlotPicker",
  ]);
});

test("serverFacet handles snapshot and local overlay ops without remote writes", async () => {
  const ops = new Map();
  const facet = createPlannerServerFacet({ now: () => new Date(2026, 11, 31, 9, 0, 0) });
  facet.declare({
    operation: (def) => ops.set(def.operationId, def),
    openuiComponent: () => {},
  });

  assert.ok(ops.has(OP_SNAPSHOT));
  assert.ok(ops.has(OP_SET_OVERLAY));
  assert.equal(ops.get(OP_SET_OVERLAY).declaredRiskLevel, "draft_write");

  const setRes = await ops
    .get(OP_SET_OVERLAY)
    .execute({ uri: "calendar:default:todo/api-scope-check", patch: { localStatus: "doing" } }, {});
  assert.equal(setRes.outcome, "confirmed");

  const snapRes = await ops.get(OP_SNAPSHOT).execute({}, {});
  assert.equal(snapRes.outcome, "confirmed");
  assert.equal(snapRes.data.mode, "demo_readonly");
  assert.equal(snapRes.data.overlays["calendar:default:todo/api-scope-check"].localStatus, "doing");
});
