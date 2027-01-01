import { createParser, defineComponent } from "@openuidev/react-lang";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { filterUnreferencedPinnedTools } from "../renderer/components/chat/MessageTranscript";
import { deriveCardActionId } from "../renderer/genui/card-context";
import {
  cocoOpenUILibrary,
  getActiveOpenUILibrary,
  listOpenUIComponentNamesByOwner,
  registerOpenUIComponent,
  unregisterOpenUIByOwner,
} from "../renderer/genui/library";
import { normalizeOpenUIStatements } from "../renderer/genui/OpenUIBlock";
import type { ToolCallView } from "../renderer/lib/orpc";
import {
  BarChartView,
  DataTableView,
  DiffListView,
  KvListView,
  RecoveryCardView,
  SnapshotStatusNotice,
} from "../renderer/renderers/data-views";
import { splitMessageSegments } from "../renderer/renderers/splitter";
import { SurfaceStateStore } from "../renderer/renderers/surface-state";
import {
  PinnedToolOutputCard,
  registerToolCardRenderer,
  resolveStatusBadgeTone,
  unregisterToolCardsByOwner,
} from "../renderer/renderers/ToolCardRegistry";

describe("SurfaceStateStore", () => {
  it("preserves user edits across re-declarations and tracks dirtySnapshot", () => {
    const store = new SurfaceStateStore();
    store.declare("s1:m1:0", "status", "pending");
    expect(store.get("s1:m1:0", "status")).toBe("pending");
    expect(store.getDirtySnapshot("s1:m1:0")).toEqual({});

    store.set("s1:m1:0", "status", "approved");
    // Re-declaring the field (e.g. after streaming/partial rerender) must keep user's edit.
    store.declare("s1:m1:0", "status", "pending");
    store.declare("s1:m1:0", "note", "");

    expect(store.get("s1:m1:0", "status")).toBe("approved");
    expect(store.getDirtySnapshot("s1:m1:0")).toEqual({ status: "approved" });
    expect(store.getSnapshot("s1:m1:0")).toEqual({ status: "approved", note: "" });
  });
});

describe("cocoOpenUILibrary", () => {
  it("parses built-in components cleanly using strict positional OpenUI Lang", () => {
    const parser = createParser(cocoOpenUILibrary.toJSONSchema(), cocoOpenUILibrary.root);
    const program = [
      'root = Card("Item #101", "Ready for review", ["sys-a:scope-a:Item/101"], "ref_abc", "hash123", [notice, kv, tbl, chart, diff, rec, sf, form, bar])',
      'notice = Callout("warning", "Heads up", "Review diff before apply")',
      'kv = KvList([{ label: "Status", value: "pending" }], null)',
      'tbl = DataTable([{ key: "id", label: "ID" }], [{ id: "101" }], null, 10)',
      'chart = SummaryChart("Temps", [{ label: "Beijing", value: -5 }, { label: "Shanghai", value: 8 }], null, "city", "value", "℃")',
      'diff = DiffCard("Preview", "sys:scope:Item/101", "hash123", [{ field: "minTempC", before: 5, after: 2 }], null)',
      'rec = RecoveryCard("Outcome unknown", "Do not auto-retry", ["weather", "alerts"], "studio.weather.alerts", "coco:studio.weather:alert/shanghai")',
      'sf = SchemaForm("studio.weather.set_alert", "weather", "coco:studio.weather:alert/shanghai", [{ name: "minTempC", label: "低温", type: "number", required: true }], "预览", "保存")',
      'form = Form("edit", [noteField, selField])',
      'noteField = TextField("note", "Note", "Optional note", "")',
      'selField = SelectField("mode", "Mode", [{ label: "Safe", value: "safe" }], "safe")',
      "bar = ActionBar([btn])",
      'btn = ActionButton("Approve", "item.set_status", "m1:0:approve", "item.set_status", "scope-a", "rpc", "primary", true, ["sys-a:scope-a:Item/101"], "hash123", { id: "101" })',
    ].join("\n");

    const result = parser.parse(program);
    expect(result.meta.errors).toEqual([]);
    expect(result.root).toBeTruthy();
  });

  it("refuses to override built-in OpenUI component names", () => {
    expect(() =>
      registerOpenUIComponent(
        cocoOpenUILibrary.components.Card as Parameters<typeof registerOpenUIComponent>[0],
      ),
    ).toThrow(/Cannot override built-in OpenUI component/);
  });

  it("extends active library with composable plugin OpenUI components and tracks owners", () => {
    const owner = "test.weather";
    registerOpenUIComponent(
      defineComponent({
        name: "TestWeatherHero",
        description: "Hero temperature card",
        props: z.object({ city: z.string(), compact: z.boolean().optional() }),
        component: ({ props }) => createElement("div", null, props.city),
      }),
      { ownerId: owner },
    );
    registerOpenUIComponent(
      defineComponent({
        name: "TestWeatherHourly",
        description: "Hourly forecast strip",
        props: z.object({ city: z.string(), hours: z.number().optional() }),
        component: ({ props }) => createElement("div", null, props.city),
      }),
      { ownerId: owner },
    );
    try {
      expect(listOpenUIComponentNamesByOwner(owner)).toEqual([
        "TestWeatherHero",
        "TestWeatherHourly",
      ]);
      const lib = getActiveOpenUILibrary();
      const parser = createParser(lib.toJSONSchema(), lib.root);
      const result = parser.parse(
        [
          'root = Card("深圳天气", null, [], null, null, [hero, hourly])',
          'hero = TestWeatherHero("深圳", false)',
          'hourly = TestWeatherHourly("深圳", 12)',
        ].join("\n"),
      );
      expect(result.meta.errors).toEqual([]);
      expect(result.root).toBeTruthy();
    } finally {
      unregisterOpenUIByOwner(owner);
      expect(listOpenUIComponentNamesByOwner(owner)).toEqual([]);
    }
  });
});

describe("OpenUI helpers and collision safety", () => {
  it("prevents actionId collisions for non-ASCII labels sharing an operationId", () => {
    const approveId = deriveCardActionId({
      cardId: "m1:0",
      operationId: "studio.weather.set_alert",
      actionType: "run",
      label: "批准",
    });
    const rejectId = deriveCardActionId({
      cardId: "m1:0",
      operationId: "studio.weather.set_alert",
      actionType: "run",
      label: "拒绝",
    });
    expect(approveId).not.toBe(rejectId);
    expect(approveId.length).toBeLessThan(120);

    expect(
      deriveCardActionId({
        cardId: "m1:0",
        explicitId: "custom-id",
        actionType: "run",
        label: "忽略",
      }),
    ).toBe("custom-id");
  });

  it("deduplicates pinned tool cards only on exact dataRef matches and preserves recovery/auth/custom widgets", () => {
    const makeTool = (
      id: string,
      view: NonNullable<ToolCallView["uiHint"]>["view"],
      dataRef?: string,
      operationId?: string,
    ): ToolCallView => ({
      toolCallId: id,
      toolName: "studio.weather.forecast",
      argsSummary: "{}",
      output: "{}",
      status: "completed",
      outcome: "confirmed",
      dataRef,
      uiHint: { view, pinned: true, operationId },
    });

    const segments = splitMessageSegments(
      '```openui\nroot = Card("Forecast", null, [], "ref_1", null, [tbl])\n```',
    );
    const filtered = filterUnreferencedPinnedTools(
      [
        makeTool("t1", "record", "ref_1", "example.first"),
        makeTool("t2", "record", "ref_10", "example.second"),
        makeTool("raw", "table", "ref_raw", "example.query"),
        makeTool("custom", "table", "ref_custom", "studio.weather.forecast"),
        makeTool("t3", "recovery", "ref_1"),
        makeTool("t4", "auth", "ref_1"),
        makeTool("t5", "record", "ref_1", "studio.weather.current"),
      ],
      segments,
      (opId) => opId === "studio.weather.current" || opId === "studio.weather.forecast",
    );
    expect(filtered.map((t) => t.toolCallId)).toEqual(["t2", "custom", "t3", "t4", "t5"]);

    // Only an associated answer widget can replace this operation’s fallback.
    const composedSegments = splitMessageSegments(
      '```openui\nroot = Card("深圳天气", null, [], null, null, [hero])\nhero = WeatherHero("深圳", false)\n```',
    );
    const composedFiltered = filterUnreferencedPinnedTools(
      [
        {
          ...makeTool("t5", "record", "ref_1", "studio.weather.current"),
          uiHint: {
            view: "record",
            pinned: true,
            ownerId: "studio.weather",
            system: "forecast",
            answerWidgets: ["WeatherHero"],
            operationId: "studio.weather.current",
          },
        },
        {
          ...makeTool("unrelated", "record", "ref_other", "studio.weather.other"),
          uiHint: {
            view: "record",
            pinned: true,
            ownerId: "studio.weather",
            operationId: "studio.weather.other",
            answerWidgets: ["WeatherHourly"],
          },
        },
      ],
      composedSegments,
      (opId) => opId === "studio.weather.current",
      (owner) => (owner === "studio.weather" ? ["WeatherHero", "WeatherHourly"] : []),
    );
    expect(composedFiltered.map((t) => t.toolCallId)).toEqual(["unrelated"]);

    // Deduplicate repeated identical read-only pinned calls (keep latest), never dropping recovery/auth.
    const dupes = filterUnreferencedPinnedTools(
      [
        {
          ...makeTool("old-f", "table", "ref_a", "studio.weather.forecast"),
          uiHint: {
            view: "table",
            pinned: true,
            system: "studio.weather",
            operationId: "studio.weather.forecast",
            retryReadParams: { days: 7, city: "深圳" },
          },
        },
        {
          ...makeTool("new-f", "table", "ref_b", "studio.weather.forecast"),
          uiHint: {
            view: "table",
            pinned: true,
            system: "studio.weather",
            operationId: "studio.weather.forecast",
            retryReadParams: { city: "深圳", days: 7 },
          },
        },
        makeTool("rec-1", "recovery", "ref_c", "studio.weather.set_alert"),
        makeTool("rec-2", "recovery", "ref_d", "studio.weather.set_alert"),
      ],
      [],
      (opId) => opId === "studio.weather.forecast",
      () => [],
    );
    expect(dupes.map((t) => t.toolCallId)).toEqual(["new-f", "rec-1", "rec-2"]);

    // While streaming, defer fallback cards for plugins that own composable OpenUI widgets.
    const deferred = filterUnreferencedPinnedTools(
      [
        {
          ...makeTool("w-1", "table", "ref_x", "studio.weather.forecast"),
          uiHint: {
            view: "table",
            pinned: true,
            ownerId: "studio.weather",
            system: "studio.weather",
            operationId: "studio.weather.forecast",
          },
        },
        {
          ...makeTool("plain-1", "table", "ref_y", "studio.plain.list"),
          uiHint: {
            view: "table",
            pinned: true,
            system: "studio.plain",
            operationId: "studio.plain.list",
          },
        },
        makeTool("auth-1", "auth", "ref_z", "studio.weather.alerts"),
      ],
      [],
      () => false,
      (owner) => (owner === "studio.weather" ? ["WeatherDaily"] : []),
      { deferPluginFallback: true },
    );
    expect(deferred.map((t) => t.toolCallId)).toEqual(["auth-1"]);
  });

  it("normalizes single-line packed OpenUI assignments without touching quoted strings", () => {
    expect(
      normalizeOpenUIStatements(
        'root = Card("a) b = c", null, [], null, null, [uv]) uv = WeatherUv("深圳")',
      ),
    ).toBe('root = Card("a) b = c", null, [], null, null, [uv])\nuv = WeatherUv("深圳")');
  });

  it("maps Chinese and English status labels to semantic badge tones", () => {
    expect(resolveStatusBadgeTone("告警中")).toBe("danger");
    expect(resolveStatusBadgeTone("拉取失败")).toBe("danger");
    expect(resolveStatusBadgeTone("failed")).toBe("danger");
    expect(resolveStatusBadgeTone("待核实")).toBe("warning");
    expect(resolveStatusBadgeTone("pending")).toBe("warning");
    expect(resolveStatusBadgeTone("正常")).toBe("success");
    expect(resolveStatusBadgeTone("晴")).toBe("success");
    expect(resolveStatusBadgeTone("confirmed")).toBe("success");
    expect(resolveStatusBadgeTone("多云")).toBe("info");
  });
});

describe("data-views rendering", () => {
  it("renders signed BarChartView with zero axis for negative values and omits button when static", () => {
    const html = renderToStaticMarkup(
      createElement(BarChartView, {
        title: "实时气温",
        unit: "℃",
        items: [
          { label: "哈尔滨", value: -10 },
          { label: "上海", value: 10 },
        ],
      }),
    );
    expect(html).toContain("实时气温");
    expect(html).toContain("-10 ℃");
    expect(html).toContain("10 ℃");
    expect(html).toContain("bg-sky-500/80");
    // Zero-axis divider rendered at 50% between -10 and +10
    expect(html).toContain("left:50%");
    // Non-interactive mode must not emit clickable buttons or cursor-pointer
    expect(html).not.toContain("<button");
    expect(html).not.toContain("cursor-pointer");

    const interactiveHtml = renderToStaticMarkup(
      createElement(BarChartView, {
        items: [{ label: "上海", value: 10 }],
        onSelectItem: () => {},
      }),
    );
    expect(interactiveHtml).toContain("<button");
  });

  it("renders KvListView, DataTableView, DiffListView, RecoveryCardView, and SnapshotStatusNotice", () => {
    expect(renderToStaticMarkup(createElement(SnapshotStatusNotice, {}))).toBe("");
    const noticeHtml = renderToStaticMarkup(
      createElement(SnapshotStatusNotice, { loading: true, error: "数据快照已过期（只读）" }),
    );
    expect(noticeHtml).toContain("正在读取快照...");
    expect(noticeHtml).toContain("数据快照已过期（只读）");

    const kvHtml = renderToStaticMarkup(
      createElement(KvListView, { items: [{ label: "温度", value: "12℃" }], monoKeys: true }),
    );
    expect(kvHtml).toContain("温度");
    expect(kvHtml).toContain("12℃");

    const tblHtml = renderToStaticMarkup(
      createElement(DataTableView, {
        columns: [{ key: "city", label: "城市" }],
        rows: [],
        page: { dataRef: "r1", offset: 0, limit: 10, totalRows: 25, hasMore: true, data: [] },
        limit: 10,
        offset: 0,
        loading: false,
        error: null,
        onOffsetChange: () => {},
      }),
    );
    expect(tblHtml).toContain("暂无数据");
    expect(tblHtml).toContain("1–10 / 25");

    const diffHtml = renderToStaticMarkup(
      createElement(DiffListView, {
        title: "变更预览",
        hash: "abcdef1234567890",
        rows: [{ field: "minTempC", before: 5, after: 2 }],
      }),
    );
    expect(diffHtml).toContain("hash: abcdef123456");
    expect(diffHtml).toContain("minTempC");

    const recHtml = renderToStaticMarkup(
      createElement(RecoveryCardView, {
        title: "待核实",
        message: "禁止自动重放",
        recoveryCommand: ["weather", "alerts", "--json"],
        onVerify: () => {},
        onCopy: () => {},
      }),
    );
    expect(recHtml).toContain("weather alerts --json");
    expect(recHtml).toContain("只读核实");
    expect(recHtml).toContain("复制命令");
  });

  it("renders plugin-registered custom widgets in PinnedToolOutputCard by operationId while preserving errors", () => {
    const owner = "test.widget.plugin";
    registerToolCardRenderer(
      "test.widget.current",
      ({ tool }) => createElement("div", { "data-custom-widget": "ok" }, tool.uiHint?.title),
      { ownerId: owner },
    );
    try {
      const okHtml = renderToStaticMarkup(
        createElement(PinnedToolOutputCard, {
          tool: {
            toolCallId: "tc1",
            toolName: "cli_call",
            argsSummary: "{}",
            output: "{}",
            status: "completed",
            outcome: "confirmed",
            uiHint: {
              view: "record",
              pinned: true,
              title: "上海 · 实时天气",
              operationId: "test.widget.current",
            },
          },
          onAction: () => {},
        }),
      );
      expect(okHtml).toContain('data-custom-widget="ok"');
      expect(okHtml).toContain("上海 · 实时天气");

      // Error/rejected outcomes must fall back to generic card rather than mounting custom widget.
      const errHtml = renderToStaticMarkup(
        createElement(PinnedToolOutputCard, {
          tool: {
            toolCallId: "tc2",
            toolName: "cli_call",
            argsSummary: "{}",
            output: "{}",
            status: "error",
            outcome: "rejected",
            uiHint: {
              view: "record",
              pinned: true,
              title: "失败记录",
              operationId: "test.widget.current",
            },
          },
          onAction: () => {},
        }),
      );
      expect(errHtml).not.toContain('data-custom-widget="ok"');
      expect(errHtml).toContain("失败记录");
    } finally {
      unregisterToolCardsByOwner(owner);
    }
  });
});
