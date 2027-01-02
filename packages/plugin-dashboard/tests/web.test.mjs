import assert from "node:assert/strict";
import test from "node:test";
import {
  BENTO_LAYOUTS,
  cycleCardSize,
  deriveCardTitleFromMessage,
  extractFirstOpenUIBlock,
  formatBoardFileName,
  getBentoTileClass,
  moveArrayItem,
} from "../dist/contract.js";
import { buildBoardHtml } from "../dist/web/export-html.js";
import { webFacet } from "../dist/web.js";

test("dashboard contract helpers format .board names, cycle sizes, and extract OpenUI titles", () => {
  assert.equal(formatBoardFileName("周报"), "周报.board");
  assert.equal(formatBoardFileName("周报.board"), "周报.board");
  assert.equal(formatBoardFileName("  "), "未命名.board");

  assert.equal(cycleCardSize("sm"), "wide");
  assert.equal(cycleCardSize("wide"), "tall");
  assert.equal(cycleCardSize("tall"), "lg");
  assert.equal(cycleCardSize("lg"), "sm");

  assert.deepEqual(moveArrayItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);

  const text = [
    "汇总如下：",
    "```openui",
    'root = Card("本周发布统计", null, [], null, null, [])',
    "```",
  ].join("\n");
  assert.ok(extractFirstOpenUIBlock(text)?.includes("本周发布统计"));
  assert.equal(deriveCardTitleFromMessage(text, true), "本周发布统计");
  assert.equal(deriveCardTitleFromMessage("\n## 每日简报\n- OK", false), "每日简报");
});

test("dashboard webFacet declares sidebarNavItem, appView, and inspectorTab", () => {
  const navs = [];
  const views = [];
  const tabs = [];
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
  };

  webFacet.declare(
    {
      sidebarNavItem: (item) => navs.push(item),
      sidebarSection: () => {},
      blockRenderer: () => {},
      toolCardRenderer: () => {},
      openuiComponent: () => {},
      openuiAction: () => {},
      settingsCard: () => {},
      appView: (spec, comp) => views.push({ spec, comp }),
      inspectorTab: (tab) => tabs.push(tab),
    },
    {
      React: fakeReact,
      invokeOperation: async () => ({
        outcome: "confirmed",
        data: { folders: [], dashboards: [] },
      }),
    },
  );

  assert.equal(navs.length, 1);
  assert.equal(navs[0].id, "dashboard");
  assert.equal(navs[0].label, "看板");
  assert.equal(views.length, 1);
  assert.equal(views[0].spec.id, "dashboard");
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].id, "dashboard_bento");
  assert.equal(tabs[0].label, "看板");
});

test("getBentoTileClass covers all 5 Bento presets across canvas and sidebar modes", () => {
  for (const preset of BENTO_LAYOUTS) {
    assert.ok(getBentoTileClass(preset, 0, "sm", "canvas").includes("col-span-"));
    assert.ok(getBentoTileClass(preset, 0, "sm", "sidebar").includes("col-span-"));
  }
  assert.equal(
    getBentoTileClass("hero", 0, "sm", "canvas"),
    "col-span-1 sm:col-span-2 lg:col-span-3 row-span-2",
  );
  assert.equal(getBentoTileClass("hero", 0, "sm", "sidebar"), "col-span-2 row-span-2");
  assert.equal(
    getBentoTileClass("sidebar_split", 0, "sm", "canvas"),
    "col-span-1 lg:col-span-2 row-span-2",
  );
  assert.equal(
    getBentoTileClass("sidebar_split", 3, "sm", "canvas"),
    "col-span-1 lg:col-span-2 row-span-1",
  );
  assert.equal(
    getBentoTileClass("magazine", 0, "sm", "canvas"),
    "col-span-1 sm:col-span-2 lg:col-span-4 row-span-1",
  );
  assert.equal(
    getBentoTileClass("magazine", 1, "sm", "canvas"),
    "col-span-1 sm:col-span-2 lg:col-span-2 row-span-2",
  );
  assert.equal(getBentoTileClass("compact", 2, "lg", "canvas"), "col-span-1 row-span-1");
  assert.equal(
    getBentoTileClass("balanced", 0, "wide", "canvas"),
    "col-span-1 sm:col-span-2 row-span-1",
  );
});

test("buildBoardHtml outputs self-contained HIG light/dark HTML with XSS escaping", () => {
  const html = buildBoardHtml({
    dashboardId: "dash_1",
    folderId: null,
    title: "生产监控 <script>alert(1)</script>",
    description: "核心 SLO",
    tags: ["ops"],
    layout: "magazine",
    theme: "dark",
    sortOrder: 0,
    pinned: false,
    cardCount: 2,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-02T12:00:00.000Z",
    cards: [
      {
        cardId: "c1",
        dashboardId: "dash_1",
        kind: "metric",
        title: "可用率",
        size: "sm",
        sortOrder: 0,
        config: { value: "99.98", unit: "%", delta: "+0.02%", tone: "success" },
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-02T12:00:00.000Z",
      },
      {
        cardId: "c2",
        dashboardId: "dash_1",
        kind: "note",
        title: "备注",
        size: "wide",
        sortOrder: 1,
        config: { body: '<img src=x onerror="alert(2)">' },
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-02T12:00:00.000Z",
      },
    ],
  });

  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(html.includes('data-theme="dark"'));
  assert.ok(html.includes('data-layout="magazine"'));
  assert.ok(html.includes("prefers-color-scheme: dark"));
  // Apple HIG Light & Dark tokens
  assert.ok(html.includes("#f5f5f7"));
  assert.ok(html.includes("#000000"));
  assert.ok(html.includes("#1c1c1e"));
  assert.ok(html.includes("#0071e3"));
  assert.ok(html.includes("#0a84ff"));
  // Switchers
  for (const preset of BENTO_LAYOUTS) {
    assert.ok(html.includes(`data-layout-btn="${preset}"`));
  }
  assert.ok(html.includes('data-theme-btn="light"'));
  assert.ok(html.includes('data-theme-btn="dark"'));
  assert.ok(html.includes('data-theme-btn="system"'));
  // XSS escaping
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes('onerror="alert(2)"'));
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(2)&quot;&gt;"));
});
