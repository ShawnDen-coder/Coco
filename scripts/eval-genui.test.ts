import { describe, expect, it } from "vitest";
import { DEFAULT_GENUI_EVAL_CASES, evaluateGenUIResponse } from "./eval-genui.mjs";

describe("GenUI golden eval harness", () => {
  it("passes clean composable widget responses", () => {
    const coldCase = DEFAULT_GENUI_EVAL_CASES.find((c) => c.id === "weather-hero-cold-warm");
    if (!coldCase) throw new Error("Missing weather-hero-cold-warm eval case");
    const res = evaluateGenUIResponse({
      evalCase: coldCase,
      toolNames: ["studio_weather_current"],
      pinnedDataRefs: ["ref_1"],
      responseText:
        '现在微凉。\n\n```openui\nroot = Card("深圳", null, [], null, null, [hero])\nhero = WeatherHero("深圳", false)\n```',
      parseOpenUI: () => ({ meta: { errors: [] } }),
    });
    expect(res.passed).toBe(true);
    expect(res.failures).toEqual([]);
  });

  it("catches bash fallback, SummaryChart null/null, duplicate KvList, and missing widgets", () => {
    const weeklyCase = DEFAULT_GENUI_EVAL_CASES.find((c) => c.id === "weather-weekly-uv");
    if (!weeklyCase) throw new Error("Missing weather-weekly-uv eval case");
    const res = evaluateGenUIResponse({
      evalCase: weeklyCase,
      toolNames: ["bash"],
      pinnedDataRefs: ["ref_73a59d2b"],
      responseText: [
        "```openui",
        'root = Card("深圳", null, [], "ref_73a59d2b", null, [kv, chart])',
        'kv = KvList(null, "ref_73a59d2b")',
        'chart = SummaryChart("逐时气温", null, null, "label", "value", "℃")',
        "```",
      ].join("\n"),
      parseOpenUI: () => ({ meta: { errors: [] } }),
    });
    expect(res.passed).toBe(false);
    expect(
      res.failures.some((f) => f.includes('missing expected tool "studio_weather_current"')),
    ).toBe(true);
    expect(res.failures.some((f) => f.includes('forbidden fallback tool "bash"'))).toBe(true);
    expect(
      res.failures.some((f) => f.includes('missing expected OpenUI component "WeatherDaily"')),
    ).toBe(true);
    expect(res.failures.some((f) => f.includes("SummaryChart called with both items=null"))).toBe(
      true,
    );
    expect(res.failures.some((f) => f.includes("redundant KvList"))).toBe(true);
  });
});
