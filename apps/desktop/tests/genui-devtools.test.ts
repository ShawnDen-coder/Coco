import type { ElementNode } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { composePinnedTools } from "../renderer/components/chat/MessageTranscript";
import { buildTurnComposition } from "../renderer/devtools/composition";
import type { ToolCallView } from "../renderer/lib/orpc";
import { splitMessageSegments } from "../renderer/renderers/splitter";

function makeTool(overrides: Partial<ToolCallView>): ToolCallView {
  return {
    toolCallId: "tc-1",
    toolName: "plugin_tool",
    argsSummary: "{}",
    output: "{}",
    status: "completed",
    outcome: "confirmed",
    ...overrides,
  };
}

describe("composePinnedTools decisions", () => {
  it("explains kept, suppressed_by_data_ref, folded_process_table, and deduped outcomes", () => {
    const text = [
      "结果如下：",
      "```openui",
      'root = Card("摘要", null, [], "ref_1", null, [tbl])',
      'tbl = DataTable([{ key: "name", label: "名称" }], null, "ref_1", 10)',
      "```",
    ].join("\n");
    const segments = splitMessageSegments(text);
    const tools: ToolCallView[] = [
      makeTool({
        toolCallId: "t-ref",
        dataRef: "ref_1",
        uiHint: { view: "table", pinned: false, system: "sys", operationId: "sys.list" },
      }),
      makeTool({
        toolCallId: "t-table",
        dataRef: "ref_2",
        uiHint: { view: "table", pinned: true, system: "sys", operationId: "sys.list" },
      }),
      makeTool({
        toolCallId: "t-rec-1",
        dataRef: "ref_3",
        argsSummary: '{"id":1}',
        uiHint: { view: "record", pinned: true, system: "sys", operationId: "sys.get" },
      }),
      makeTool({
        toolCallId: "t-rec-2",
        dataRef: "ref_4",
        argsSummary: '{"id":1}',
        uiHint: { view: "record", pinned: true, system: "sys", operationId: "sys.get" },
      }),
      makeTool({
        toolCallId: "t-data-ref",
        dataRef: "ref_1",
        uiHint: { view: "record", pinned: true, system: "sys", operationId: "sys.detail" },
      }),
      makeTool({
        toolCallId: "t-auth",
        uiHint: { view: "auth", pinned: true, system: "sys", operationId: "sys.auth" },
      }),
    ];

    const { kept, decisions } = composePinnedTools(
      tools,
      segments,
      () => false,
      () => [],
    );

    expect(kept.map((t) => t.toolCallId)).toEqual(["t-rec-2", "t-auth"]);
    const byId = new Map(decisions.map((d) => [d.toolCallId, d.status]));
    expect(byId.get("t-ref")).toBe("no_pinned_hint");
    expect(byId.get("t-table")).toBe("folded_process_table");
    expect(byId.get("t-rec-1")).toBe("deduped");
    expect(byId.get("t-rec-2")).toBe("kept");
    expect(byId.get("t-data-ref")).toBe("suppressed_by_data_ref");
    expect(byId.get("t-auth")).toBe("kept_safety");
  });
});

describe("buildTurnComposition", () => {
  it("combines segment ownership, OpenUI AST tree, app links, and layout hints", () => {
    const text = [
      "请查看 [偏好设置](coco://ui/settings/preferences) 和天气详情：",
      "```openui",
      'root = Card("深圳天气", null, [], "ref_w", null, [hero, link])',
      'hero = WeatherHero("深圳")',
      'link = OpenView("coco://ui/plugins/studio.weather/city-alerts")',
      "```",
    ].join("\n");

    const fakeRoot = {
      typeName: "Card",
      props: {
        sourceDataRef: "ref_w",
        children: [
          { typeName: "WeatherHero", props: { city: "深圳" } },
          { typeName: "OpenView", props: { uri: "coco://ui/plugins/studio.weather/city-alerts" } },
        ],
      },
    } as unknown as ElementNode;

    const comp = buildTurnComposition({
      messageId: "m-1",
      text,
      toolCalls: [
        makeTool({
          toolCallId: "t-1",
          dataRef: "ref_w",
          uiHint: { view: "record", pinned: true, system: "weather", operationId: "weather.get" },
        }),
      ],
      getBlockOwner: (lang) => (lang === "openui" ? "builtin" : undefined),
      getComponentOwner: (name) => (name === "WeatherHero" ? "studio.weather" : "builtin"),
      parseOpenUI: () => ({ root: fakeRoot, errors: [] }),
    });

    expect(comp.segments.map((s) => ({ kind: s.kind, owner: s.owner }))).toEqual([
      { kind: "markdown", owner: "builtin" },
      { kind: "openui", owner: "builtin" },
    ]);
    expect(comp.segments[1]?.rawCode).toContain("WeatherHero");
    expect(comp.segments[1]?.openuiNodes?.[0]).toMatchObject({
      name: "Card",
      owner: "builtin",
      dataSource: "card:ref_w",
    });
    expect(comp.segments[1]?.openuiNodes?.[0]?.children.map((c) => [c.name, c.owner])).toEqual([
      ["WeatherHero", "studio.weather"],
      ["OpenView", "builtin"],
    ]);
    expect(comp.appLinks).toEqual([
      "coco://ui/settings/preferences",
      "coco://ui/plugins/studio.weather/city-alerts",
    ]);
    expect(comp.keptPinnedCount).toBe(0);
    expect(comp.toolDecisions[0]?.status).toBe("suppressed_by_data_ref");
    expect(comp.errorCount).toBe(0);
    expect(comp.layoutHint).toContain("双列 Grid");
  });
});
