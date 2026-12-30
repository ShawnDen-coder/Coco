import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Golden prompt evaluation cases for Coco's Generative UI pipeline.
 * Run deterministically in CI against fixture responses via `scripts/eval-genui.test.ts`,
 * or run a local fixture file manually with:
 *   node scripts/eval-genui.mjs --fixtures ./path/to/fixtures.json
 */
export const DEFAULT_GENUI_EVAL_CASES = [
  {
    id: "weather-hero-cold-warm",
    prompt: "深圳现在冷不冷？",
    expectedTools: ["studio_weather_current"],
    forbiddenTools: ["bash"],
    expectedComponents: ["WeatherHero"],
    forbidDuplicatePinnedKv: true,
  },
  {
    id: "weather-hourly-rain",
    prompt: "深圳接下来几点会下雨？",
    expectedTools: ["studio_weather_current"],
    forbiddenTools: ["bash"],
    expectedComponents: ["WeatherHourly"],
    forbidDuplicatePinnedKv: true,
  },
  {
    id: "weather-weekly-uv",
    prompt: "深圳这周天气和紫外线怎么样？",
    expectedTools: ["studio_weather_current"],
    forbiddenTools: ["bash"],
    expectedComponents: ["WeatherDaily", "WeatherUv"],
    forbidDuplicatePinnedKv: true,
  },
  {
    id: "weather-wind-only",
    prompt: "深圳今天风大吗？",
    expectedTools: ["studio_weather_current"],
    forbiddenTools: ["bash"],
    expectedComponents: ["WeatherWind"],
    forbidDuplicatePinnedKv: true,
  },
  {
    id: "weather-compare-cities",
    prompt: "对比上海、北京、哈尔滨今天的气温",
    expectedTools: ["studio_weather_compare"],
    forbiddenTools: ["bash"],
    expectedComponents: [],
    forbidEmptySummaryChart: true,
  },
  {
    id: "weather-alerts-manage",
    prompt: "查看或设置上海 5-35℃ 预警规则",
    expectedTools: ["studio_weather_alerts"],
    forbiddenTools: ["bash"],
    expectedComponents: ["WeatherAlerts"],
  },
];

const OPENUI_FENCE_RE = /```openui\s*\r?\n([\s\S]*?)```/gi;
const EMPTY_SUMMARY_CHART_RE = /SummaryChart\s*\([^)]*,\s*null\s*,\s*null(?:\s*,|\s*\))/;

export function extractOpenUIBlocks(text) {
  const blocks = [];
  for (const match of String(text ?? "").matchAll(OPENUI_FENCE_RE)) {
    if (match[1]?.trim()) blocks.push(match[1].trim());
  }
  return blocks;
}

/**
 * Score a single GenUI turn against its contract expectations.
 */
export function evaluateGenUIResponse({
  responseText = "",
  toolNames = [],
  pinnedDataRefs = [],
  evalCase,
  parseOpenUI,
}) {
  const failures = [];
  const blocks = extractOpenUIBlocks(responseText);
  const combinedCode = blocks.join("\n");

  for (const expectedTool of evalCase.expectedTools ?? []) {
    if (!toolNames.includes(expectedTool)) {
      failures.push(
        `missing expected tool "${expectedTool}" (got: ${toolNames.join(", ") || "none"})`,
      );
    }
  }
  for (const forbidden of evalCase.forbiddenTools ?? []) {
    if (toolNames.includes(forbidden)) {
      failures.push(`used forbidden fallback tool "${forbidden}"`);
    }
  }

  if (typeof parseOpenUI === "function") {
    for (let i = 0; i < blocks.length; i += 1) {
      const parsed = parseOpenUI(blocks[i]);
      const errors = parsed?.meta?.errors ?? [];
      if (errors.length > 0) {
        failures.push(
          `openui block #${i + 1} parse error: ${errors.map((e) => e.message).join("; ")}`,
        );
      }
    }
  }

  for (const comp of evalCase.expectedComponents ?? []) {
    if (!new RegExp(`\\b${comp}\\s*\\(`).test(combinedCode)) {
      failures.push(`missing expected OpenUI component "${comp}"`);
    }
  }

  if (evalCase.forbidEmptySummaryChart !== false && EMPTY_SUMMARY_CHART_RE.test(combinedCode)) {
    failures.push("SummaryChart called with both items=null and dataRef=null");
  }

  if (evalCase.forbidDuplicatePinnedKv) {
    for (const ref of pinnedDataRefs) {
      const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`KvList\\s*\\([^)]*${escaped}`).test(combinedCode)) {
        failures.push(`redundant KvList wrapping pinned dataRef "${ref}"`);
      }
    }
  }

  return {
    id: evalCase.id,
    passed: failures.length === 0,
    failures,
    blockCount: blocks.length,
  };
}

function main() {
  const args = process.argv.slice(2);
  const fixturesIdx = args.indexOf("--fixtures");
  if (fixturesIdx === -1 || !args[fixturesIdx + 1]) {
    console.log(
      "Usage: node scripts/eval-genui.mjs --fixtures <responses.json>\n" +
        `Loaded ${DEFAULT_GENUI_EVAL_CASES.length} golden cases: ${DEFAULT_GENUI_EVAL_CASES.map((c) => c.id).join(", ")}`,
    );
    return;
  }

  const raw = JSON.parse(readFileSync(args[fixturesIdx + 1], "utf8"));
  let failed = 0;
  for (const evalCase of DEFAULT_GENUI_EVAL_CASES) {
    const sample = raw[evalCase.id];
    if (!sample) continue;
    const result = evaluateGenUIResponse({
      responseText: sample.responseText ?? "",
      toolNames: sample.toolNames ?? [],
      pinnedDataRefs: sample.pinnedDataRefs ?? [],
      evalCase,
    });
    console.log(
      `${result.passed ? "PASS" : "FAIL"} ${result.id}${result.failures.length ? ` -> ${result.failures.join(" | ")}` : ""}`,
    );
    if (!result.passed) failed += 1;
  }
  if (failed > 0) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
