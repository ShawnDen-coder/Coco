import assert from "node:assert/strict";

test("imports browser changes once without overwriting newer edits or undoing a reset", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "planner-import-"));
  const uri = "calendar:default:todo/api-scope-check";
  const invoke = runtime(dir);
  const legacy = JSON.stringify({ [uri]: { uri, localStatus: "doing" } });
  let stored = legacy;
  globalThis.localStorage = {
    getItem: () => stored,
    removeItem: () => {
      stored = null;
    },
  };
  t.after(() => {
    delete globalThis.localStorage;
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal((await refreshPlannerSnapshot(invoke)).overlays[uri].localStatus, "doing");
  assert.equal(stored, null);
  await patchPlannerOverlay(uri, { localStatus: "done" }, invoke);
  stored = legacy;
  assert.equal((await refreshPlannerSnapshot(invoke)).overlays[uri].localStatus, "done");
  await resetPlannerOverlays(invoke);
  stored = legacy;
  assert.deepEqual((await refreshPlannerSnapshot(runtime(dir))).overlays, {});
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OP_SET_OVERLAY, OP_SNAPSHOT } from "../dist/contract.js";
import { createPlannerServerFacet } from "../dist/server.js";
import {
  getPlannerSnapshot,
  patchPlannerOverlay,
  refreshPlannerSnapshot,
  resetPlannerOverlays,
} from "../dist/web/store.js";

function runtime(stateDir) {
  const ops = new Map();
  createPlannerServerFacet().declare({
    stateDir,
    operation: (def) => ops.set(def.operationId, def),
  });
  return async (id, input) => {
    const op = ops.get(id);
    const result = op.inputSchema.safeParse(input);
    if (!result.success) throw Error(result.error.message);
    return op.execute(result.data, {});
  };
}
test("shares agent, workbench and card changes across restarts without optimistic false success", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "planner-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const invoke = runtime(dir);
  const uri = "calendar:default:todo/api-scope-check";
  await invoke(OP_SET_OVERLAY, { uri, patch: { localStatus: "doing" } });
  assert.equal((await refreshPlannerSnapshot(invoke)).overlays[uri]?.localStatus, "doing");
  await Promise.all([
    patchPlannerOverlay(uri, { pinned: true }, invoke),
    patchPlannerOverlay(uri, { localStatus: "done" }, invoke),
  ]);
  const reopened = runtime(dir);
  const { data } = await reopened(OP_SNAPSHOT, {});
  assert.equal(data.overlays[uri].pinned, true);
  assert.equal(data.overlays[uri].localStatus, "done");
  await assert.rejects(
    patchPlannerOverlay(uri, { pinned: false }, async () => ({ outcome: "rejected" })),
  );
  assert.equal(getPlannerSnapshot().overlays[uri].pinned, true);
  await resetPlannerOverlays(reopened);
  assert.deepEqual((await runtime(dir)(OP_SNAPSHOT, {})).data.overlays, {});
  await assert.rejects(invoke(OP_SET_OVERLAY, { uri, patch: { password: "fixture" } }));
});
