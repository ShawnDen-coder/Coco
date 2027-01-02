import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  OP_CREATE_BOARD,
  OP_CREATE_CARD,
  OP_CREATE_FOLDER,
  OP_DELETE_BOARD,
  OP_DELETE_CARD,
  OP_DELETE_FOLDER,
  OP_REORDER_CARDS,
  OP_STATE,
  OP_UPDATE_BOARD,
  OP_UPDATE_CARD,
  OP_UPDATE_FOLDER,
} from "../dist/contract.js";
import { createDashboardServerFacet } from "../dist/server.js";

function mountOperations(stateDir) {
  const ops = new Map();
  const facet = createDashboardServerFacet();
  facet.declare({
    stateDir,
    operation(def) {
      ops.set(def.operationId, def);
    },
    connector() {},
    uiAction() {},
    runsOf() {},
    onDispose() {},
  });
  return {
    ops,
    async call(id, input = {}) {
      const op = ops.get(id);
      assert.ok(op, `missing op ${id}`);
      const parsed = op.inputSchema.safeParse(input);
      assert.equal(parsed.success, true, parsed.error?.message);
      return op.execute(parsed.data, {
        principal: { kind: "user", actorId: "test", scopes: [] },
        scope: "local",
      });
    },
  };
}

test("dashboard plugin persists folders, .board files, Bento cards, and safely unfiles on folder delete", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-plugin-dash-"));
  try {
    const first = mountOperations(dir);

    const folderRes = await first.call(OP_CREATE_FOLDER, {
      name: "  运营总览  ",
      description: "核心指标",
    });
    assert.equal(folderRes.outcome, "confirmed");
    const folder = folderRes.data;
    assert.equal(folder.name, "运营总览");

    const renamed = await first.call(OP_UPDATE_FOLDER, {
      folderId: folder.folderId,
      name: "产品与运营",
    });
    assert.equal(renamed.data.name, "产品与运营");

    const boardRes = await first.call(OP_CREATE_BOARD, {
      title: "每周复盘",
      folderId: folder.folderId,
      tags: ["周报", "周报", "指标"],
      pinned: true,
    });
    assert.equal(boardRes.outcome, "confirmed");
    const board = boardRes.data;
    assert.deepEqual(board.tags, ["周报", "指标"]);

    const c1 = (
      await first.call(OP_CREATE_CARD, {
        dashboardId: board.dashboardId,
        kind: "metric",
        title: "完成任务",
        size: "sm",
        config: { value: "42", unit: "个", delta: "+12%", tone: "success" },
      })
    ).data;
    const c2 = (
      await first.call(OP_CREATE_CARD, {
        dashboardId: board.dashboardId,
        kind: "prompt",
        title: "生成周报",
        size: "sm",
        config: { prompt: "汇总本周完成项" },
      })
    ).data;
    const c3 = (
      await first.call(OP_CREATE_CARD, {
        dashboardId: board.dashboardId,
        kind: "openui",
        title: "趋势图",
        config: { code: 'root = Card("趋势", null, [], null, null, [])' },
      })
    ).data;
    assert.equal(c3.size, "wide");

    const reordered = (
      await first.call(OP_REORDER_CARDS, {
        dashboardId: board.dashboardId,
        cardIds: [c3.cardId, c1.cardId],
      })
    ).data;
    assert.deepEqual(
      reordered.map((c) => c.cardId),
      [c3.cardId, c1.cardId, c2.cardId],
    );

    const edited = (
      await first.call(OP_UPDATE_CARD, {
        cardId: c1.cardId,
        size: "lg",
        title: "完成率",
        config: { value: "96", unit: "%", tone: "info" },
      })
    ).data;
    assert.equal(edited.size, "lg");
    assert.equal(edited.title, "完成率");

    // Reload from disk to verify atomic persistence
    const reloaded = mountOperations(dir);
    const snap = (await reloaded.call(OP_STATE)).data;
    assert.equal(snap.folders.length, 1);
    assert.equal(snap.dashboards.length, 1);
    assert.equal(snap.dashboards[0].cardCount, 3);
    assert.deepEqual(
      snap.dashboards[0].cards.map((c) => c.cardId),
      [c3.cardId, c1.cardId, c2.cardId],
    );

    // Deleting a folder safely moves its boards back to root
    const delFolder = (await reloaded.call(OP_DELETE_FOLDER, { folderId: folder.folderId })).data;
    assert.deepEqual(delFolder, { ok: true, unfiledCount: 1 });
    const afterFolderDel = (await reloaded.call(OP_STATE)).data;
    assert.equal(afterFolderDel.folders.length, 0);
    assert.equal(afterFolderDel.dashboards[0].folderId, null);
    assert.equal(afterFolderDel.dashboards[0].cardCount, 3);

    // Moving a missing folder rejects cleanly
    const badMove = await reloaded.call(OP_UPDATE_BOARD, {
      dashboardId: board.dashboardId,
      folderId: "missing_folder",
    });
    assert.equal(badMove.outcome, "rejected");

    await reloaded.call(OP_DELETE_CARD, { cardId: c2.cardId });
    assert.equal((await reloaded.call(OP_STATE)).data.dashboards[0].cardCount, 2);

    await reloaded.call(OP_DELETE_BOARD, { dashboardId: board.dashboardId });
    assert.equal((await reloaded.call(OP_STATE)).data.dashboards.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dashboard plugin persists Bento layout and HIG theme with legacy JSON fallback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-plugin-dash-style-"));
  try {
    const first = mountOperations(dir);
    const created = (
      await first.call(OP_CREATE_BOARD, {
        title: "运维大屏",
        layout: "magazine",
        theme: "dark",
      })
    ).data;
    assert.equal(created.layout, "magazine");
    assert.equal(created.theme, "dark");

    const updated = (
      await first.call(OP_UPDATE_BOARD, {
        dashboardId: created.dashboardId,
        layout: "hero",
        theme: "light",
      })
    ).data;
    assert.equal(updated.layout, "hero");
    assert.equal(updated.theme, "light");

    // Unknown layout/theme values are ignored and preserve existing values
    const ignored = (
      await first.call(OP_UPDATE_BOARD, {
        dashboardId: created.dashboardId,
        layout: "invalid_layout",
        theme: "sepia",
      })
    ).data;
    assert.equal(ignored.layout, "hero");
    assert.equal(ignored.theme, "light");

    // Reload from disk preserves layout & theme
    const reloaded = mountOperations(dir);
    const snap = (await reloaded.call(OP_STATE)).data;
    assert.equal(snap.dashboards[0].layout, "hero");
    assert.equal(snap.dashboards[0].theme, "light");

    // Legacy boards without layout/theme default to balanced + system
    const stateFile = join(dir, "dashboards.v1.json");
    const raw = JSON.parse(readFileSync(stateFile, "utf8"));
    delete raw.boards[0].layout;
    delete raw.boards[0].theme;
    writeFileSync(stateFile, JSON.stringify(raw, null, 2));

    const migrated = mountOperations(dir);
    const migratedSnap = (await migrated.call(OP_STATE)).data;
    assert.equal(migratedSnap.dashboards[0].layout, "balanced");
    assert.equal(migratedSnap.dashboards[0].theme, "system");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
