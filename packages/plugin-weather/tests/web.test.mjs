import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_COMPARE_CITIES,
  OP_CURRENT,
  OP_FORECAST,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PRESET_CITIES,
  WEATHER_BLOCK_LANG,
  WEATHER_OPENUI_COMPONENTS,
} from "../dist/contract.js";
import {
  createSharedWidgetLoader,
  createStandalonePart,
  renderAtmosphereCard,
  renderMetricsGrid,
  renderSunCard,
  renderUvCard,
  renderWindCard,
} from "../dist/web/widgets.js";
import {
  computeTempRangeBar,
  extractCityFromTool,
  getWeatherTheme,
  parseWidgetFromResult,
  webFacet,
} from "../dist/web.js";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

describe("studio.weather contract and manifest parity", () => {
  it("matches plugin.json and package.json metadata and keeps valid preset coordinates", () => {
    const manifest = JSON.parse(readFileSync(join(pluginDir, "plugin.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(pluginDir, "package.json"), "utf8"));

    assert.equal(manifest.name, PLUGIN_NAME);
    assert.equal(manifest.version, PLUGIN_VERSION);
    assert.equal(pkg.version, PLUGIN_VERSION);
    assert.equal(pkg.type, "module");

    const seenCities = new Set();
    const seenLabels = new Set();
    for (const entry of PRESET_CITIES) {
      assert.equal(entry.lat >= -90 && entry.lat <= 90, true, entry.city);
      assert.equal(entry.lon >= -180 && entry.lon <= 180, true, entry.city);
      assert.equal(seenCities.has(entry.city.toLowerCase()), false, entry.city);
      assert.equal(seenLabels.has(entry.label), false, entry.label);
      seenCities.add(entry.city.toLowerCase());
      seenLabels.add(entry.label);
    }

    for (const city of DEFAULT_COMPARE_CITIES) {
      assert.equal(seenCities.has(city.toLowerCase()), true, `Missing default city ${city}`);
    }
  });
});

describe("studio.weather webFacet registration", () => {
  it("shows forecast snapshots as daily cards without fetching live weather", () => {
    const tools = new Map();
    const rows = ["深圳", "上海"].map((city) => ({
      city,
      date: "2026-05-08",
      condition: "晴",
      highC: 27,
      lowC: 19,
    }));
    webFacet.declare(
      { toolCardRenderer: (name, render) => tools.set(name, render), blockRenderer() {} },
      {
        React: { createElement: (type, props, ...children) => ({ type, props, children }) },
        openui: {
          useDataSnapshot(ref) {
            if (!ref) return {};
            if (ref === "expired") return { expired: true, error: "快照已过期" };
            assert.equal(ref, "ref_days");
            return { page: { dataRef: ref, data: rows } };
          },
        },
        invokeOperation: () => assert.fail("must use the snapshot"),
      },
    );
    const forecast = tools.get(OP_FORECAST);
    assert.equal(typeof forecast, "function");
    const card = JSON.stringify(forecast({ tool: { dataRef: "ref_days" } }));
    for (const city of ["深圳", "上海"]) assert.match(card, new RegExp(city));
    assert.match(card, /日预报/);
    assert.match(card, /27°/);
    assert.doesNotMatch(card, /"table"/);
    const preview = JSON.stringify({ preview: rows });
    assert.match(JSON.stringify(forecast({ tool: { output: preview } })), /深圳/);
    const expired = forecast({
      tool: { dataRef: "expired", output: preview },
      refreshButton: "重新拉取",
    });
    assert.deepEqual(expired.children, ["快照已过期", "重新拉取"]);
  });

  it("keeps weather cards in chat without registering an expandable settings panel", () => {
    assert.equal(webFacet.name, PLUGIN_NAME);
    assert.equal(webFacet.version, PLUGIN_VERSION);

    const registered = { settingsCard: null, blocks: new Map(), toolCards: new Map() };
    const fakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    };

    webFacet.declare(
      {
        settingsCard: (fn) => {
          registered.settingsCard = fn;
        },
        toolCardRenderer: (toolName, fn) => {
          registered.toolCards.set(toolName, fn);
        },
        blockRenderer: (lang, fn) => {
          registered.blocks.set(lang, fn);
        },
      },
      {
        React: fakeReact,
        invokeOperation: async () => ({ outcome: "confirmed", data: {} }),
      },
    );

    assert.equal(registered.settingsCard, null);

    // Pinned tool card renderer mounts lightweight standalone HeroPart (not the full 4-tab Workbench).
    const pinnedRenderer = registered.toolCards.get(OP_CURRENT);
    assert.equal(typeof pinnedRenderer, "function");
    const pinnedEl = pinnedRenderer({
      tool: {
        uiHint: { retryReadParams: { city: "苏州" } },
      },
    });
    assert.equal(pinnedEl.props.city, "苏州");
    assert.equal(pinnedEl.props.initialTab, undefined);
    assert.deepEqual(pinnedEl.props.options, { compact: true });
    assert.equal(pinnedEl.props.key, "苏州");

    const blockRenderer = registered.blocks.get(WEATHER_BLOCK_LANG);
    assert.equal(typeof blockRenderer, "function");

    // Valid closed JSON spec forwards city & tab props and defaults to compact widget mode.
    const valid = blockRenderer({
      closed: true,
      code: JSON.stringify({ city: "东京", tab: "forecast" }),
    });
    assert.equal(valid.props.city, "东京");
    assert.equal(valid.props.initialTab, "forecast");
    assert.equal(valid.props.compact, true);

    // Explicit compact=false opts into full workbench view inside chat.
    const expanded = blockRenderer({
      closed: true,
      code: JSON.stringify({ city: "上海", compact: false }),
    });
    assert.equal(expanded.props.compact, false);
    assert.equal(typeof expanded.type, "function");
    assert.notEqual(pinnedEl.type, expanded.type);

    // Invalid JSON, empty code, and streaming unclosed blocks degrade gracefully.
    const invalid = blockRenderer({ closed: true, code: "{bad json" });
    assert.equal(invalid.props.role, "alert");

    const unclosed = blockRenderer({ closed: false, code: '{"city":"上海"' });
    assert.equal(unclosed.props.role, "status");
  });

  it("registers all composable OpenUI widgets with group and example when host.openui is provided", () => {
    const preview = {
      type: "CityWeather",
      id: "Shenzhen",
      城市: "深圳 (中国)",
      温度: "19.1℃",
      天气: "晴",
      hourly: {
        time: ["2026-03-01T23:00", "2026-03-02T00:00"],
        tempC: [19, 18],
        rainPct: [10, 80],
        weatherCode: [1, 61],
        isDay: [0, 0],
      },
    };
    const openuiRegistered = [];
    const pinned = new Map();
    const openuiOpts = [];
    const fakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    };
    const fakeZ = {
      object: (shape) => ({ shape }),
      string: () => ({ optional: () => "string?" }),
      number: () => ({ optional: () => "number?" }),
      boolean: () => ({ optional: () => "boolean?" }),
    };

    webFacet.declare(
      {
        blockRenderer: () => {},
        toolCardRenderer: (id, render, options) => pinned.set(id, { render, options }),
        openuiComponent: (comp, opts) => {
          openuiRegistered.push(comp);
          openuiOpts.push(opts);
        },
      },
      {
        React: fakeReact,
        invokeOperation: () => assert.fail("do not refetch a matching observation"),
        useTurnPreviews: (operationId) => {
          assert.equal(operationId, OP_CURRENT);
          return [
            { ...preview, id: "Beijing", 城市: "北京", 温度: "25℃" },
            { ...preview, 温度: "—" },
            preview,
          ];
        },
        useTurnDataRef: (id) => (id === OP_FORECAST ? "forecast" : undefined),
        openui: {
          defineComponent: (def) => def,
          z: fakeZ,
          useDataSnapshot: (ref) => ({
            page: {
              dataRef: ref,
              data: ["深圳", "北京", "深圳"].map((city, index) => ({
                city,
                type: "WeatherDay",
                date: `2026-03-0${index + 1}`,
                condition: "晴",
              })),
            },
          }),
        },
      },
    );

    assert.deepEqual(
      openuiRegistered.map((c) => c.name),
      WEATHER_OPENUI_COMPONENTS.map((c) => c.name),
    );
    assert.equal(openuiRegistered.length, 9);
    const index = openuiRegistered.findIndex((c) => c.name === "WeatherHero");
    const hero = (city) => openuiRegistered[index].component({ props: { city } });
    assert.equal(openuiOpts[index].responseLayout, "summary");
    for (const city of ["深圳", "shenzhen"]) {
      assert.match(JSON.stringify(hero(city)), /19\.1°/);
    }
    assert.equal(hero("苏州").props.city, "苏州");
    const daily = openuiRegistered.find((c) => c.name === "WeatherDaily").component;
    const forecast = JSON.stringify(daily({ props: { city: "深圳", days: 1 } }));
    assert.match(forecast, /深圳 · 1 日预报/);
    assert.doesNotMatch(forecast, /北京|03-03/);
    assert.equal(daily({ props: { city: "苏州" } }).props.city, "苏州");
    const hourly = openuiRegistered.find((c) => c.name === "WeatherHourly").component;
    const strip = JSON.stringify(hourly({ props: { city: "深圳", hours: 48 } }));
    assert.match(strip, /未来 2 小时/);
    assert.match(strip, /03-02/);
    assert.match(strip, /80%/);
    assert.equal(hourly({ props: { city: "苏州" } }).props.city, "苏州");
    assert.deepEqual(
      parseWidgetFromResult({ data: { ...preview, hourly: { ...preview.hourly, tempC: [] } } })
        .hourly,
      [],
    );
    const card = pinned.get(OP_CURRENT);
    assert.equal(card.options.responseLayout, "summary");
    const render = (output) =>
      card.render({ tool: { output, uiHint: { retryReadParams: { city: "深圳" } } } });
    assert.match(JSON.stringify(render(JSON.stringify({ ok: true, preview }))), /19\.1°/);
    for (const output of ['{"ok":', JSON.stringify({ ok: false, preview })]) {
      assert.equal(render(output).props.city, "深圳");
    }
    assert.equal(
      openuiOpts.every(
        (opt) => opt?.selfFramed === true && Boolean(opt?.group) && Boolean(opt?.example),
      ),
      true,
    );
  });

  it("renders fine-grained standalone wind, UV, sun, and atmosphere cards cleanly", () => {
    const h = (type, props, ...children) => ({ type, props: props ?? {}, children });
    const collectText = (node) => {
      if (node === null || node === undefined || typeof node === "boolean") return "";
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (Array.isArray(node)) return node.map(collectText).join(" ");
      return collectText(node.children);
    };
    const sample = {
      label: "深圳",
      tempC: 15,
      apparentTempC: 14,
      humidity: 87,
      rainPct: 10,
      windKmh: 8,
      windDirectionDeg: 113,
      uvMax: 5,
      pressureHpa: 1019,
      precipitationMm: 0,
      sunrise: "07:02",
      sunset: "17:49",
      observedAt: "2026-12-30T10:00",
    };

    assert.match(collectText(renderWindCard(h, sample)), /深圳.*风速.*8 km\/h.*113°/);
    assert.match(collectText(renderUvCard(h, sample)), /深圳.*紫外线指数.*5/);
    assert.match(collectText(renderSunCard(h, sample)), /深圳.*日出与日落.*07:02.*17:49/);
    assert.match(collectText(renderAtmosphereCard(h, sample)), /深圳.*湿度与气压.*87%.*1019 hPa/);
    assert.match(collectText(renderMetricsGrid(h, sample, true)), /体感温度.*湿度.*风速.*紫外线/);

    // Missing optional fields degrade to dashes without throwing.
    const emptyText = collectText(renderWindCard(h, { label: "北京" }));
    assert.match(emptyText, /北京.*风速.*—/);
  });

  it("skips RPC loading while OpenUI is still streaming partial arguments", () => {
    let calls = 0;
    let effectFn = null;
    const fakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useState: (init) => [init, () => {}],
      useEffect: (fn) => {
        effectFn = fn;
      },
    };
    const Part = createStandalonePart(
      fakeReact,
      async () => {
        calls += 1;
        return null;
      },
      (h, widget) => h("span", null, widget.label),
      () => true,
    );
    const tree = Part({ city: "深" });
    effectFn?.();
    assert.equal(calls, 0);
    assert.equal(JSON.stringify(tree).includes("正在生成"), true);
  });
});

describe("studio.weather iOS widget helpers", () => {
  it("maps weather codes and day/night state into distinct sky palettes", () => {
    const clearDay = getWeatherTheme(0, true);
    const clearNight = getWeatherTheme(0, false);
    assert.equal(clearDay.kind, "clear");
    assert.equal(clearNight.kind, "clear");
    assert.notEqual(clearDay.background, clearNight.background);

    assert.equal(getWeatherTheme(2, true).kind, "partly_cloudy");
    assert.equal(getWeatherTheme(3, false).kind, "cloudy");
    assert.equal(getWeatherTheme(45, true).kind, "fog");
    assert.equal(getWeatherTheme(61, true).kind, "rain");
    assert.equal(getWeatherTheme(73, true).kind, "snow");
    assert.equal(getWeatherTheme(95, false).kind, "thunder");
  });

  it("computes clamped iOS temperature range bars and current-temperature dot safely", () => {
    const bar = computeTempRangeBar(10, 20, 0, 40, 15);
    assert.equal(bar.leftPct, 25);
    assert.equal(bar.widthPct, 25);
    assert.equal(bar.dotPct, 37.5);

    // Tiny span keeps minimum visible width of 8% and clamps dot to 0..100.
    const narrow = computeTempRangeBar(10, 10, 10, 10, 99);
    assert.equal(narrow.widthPct, 8);
    assert.equal(narrow.leftPct, 0);
    assert.equal(narrow.dotPct, 100);

    // Clamps dot below weekMin to 0 and keeps bar within bounds.
    const cold = computeTempRangeBar(5, 8, 10, 20, -5);
    assert.equal(cold.leftPct, 0);
    assert.equal(cold.widthPct, 8);
    assert.equal(cold.dotPct, 0);
  });

  it("prefers structured weatherWidget payload and falls back to Chinese display keys", () => {
    const structured = { label: "上海", tempC: 12, hourly: [{ hour: "现在" }] };
    assert.equal(
      parseWidgetFromResult({
        data: { 城市: "忽略" },
        details: { weatherWidget: structured },
      }),
      structured,
    );

    const fallback = parseWidgetFromResult({
      data: {
        id: "Shanghai",
        城市: "上海 (中国)",
        温度: "-3.5℃",
        体感温度: "-7℃",
        天气: "小雨",
        湿度: "82%",
        风速: "14 km/h",
        降水量: "1.2 mm",
        气压: "1018 hPa",
        今日温差: "-5–4℃",
        降水概率: "65%",
        日出日落: "06:51 / 16:59",
        观测时间: "2026-12-29T23:00",
        数据源: "Open-Meteo (live)",
      },
    });
    assert.equal(fallback.label, "上海");
    assert.equal(fallback.tempC, -3.5);
    assert.equal(fallback.apparentTempC, -7);
    assert.equal(fallback.weatherCode, 61);
    assert.equal(fallback.humidity, 82);
    assert.equal(fallback.lowC, -5);
    assert.equal(fallback.highC, 4);
    assert.equal(fallback.sunrise, "06:51");
    assert.equal(fallback.sunset, "16:59");
    assert.deepEqual(fallback.hourly, []);

    const bothNegative = parseWidgetFromResult({ data: { 城市: "哈尔滨", 今日温差: "-18–-7℃" } });
    assert.equal(bothNegative.lowC, -18);
    assert.equal(bothNegative.highC, -7);
  });

  it("extracts city from retryReadParams, direct/cli_call argsSummary, or receipt preview", () => {
    assert.equal(extractCityFromTool({ uiHint: { retryReadParams: { city: " 上海 " } } }), "上海");
    assert.equal(extractCityFromTool({ argsSummary: '{"city":"Tokyo"}' }), "Tokyo");
    assert.equal(
      extractCityFromTool({
        argsSummary: '{"operationId":"studio.weather.current","params":{"city":"伦敦"}}',
      }),
      "伦敦",
    );
    assert.equal(extractCityFromTool({ output: '{"preview":{"城市":"北京 (中国)"}}' }), "北京");
    assert.equal(extractCityFromTool({ argsSummary: "{bad", output: "plain" }), undefined);
  });

  it("deduplicates concurrent shared loader calls and respects TTL expiry and errors", async () => {
    let clock = 10_000;
    let calls = 0;
    let shouldFail = false;
    const load = createSharedWidgetLoader(
      async (_opId, input) => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 15));
        if (shouldFail) return { outcome: "rejected", errorMessage: "offline" };
        return {
          outcome: "confirmed",
          details: { weatherWidget: { label: input.city, tempC: calls * 10 } },
        };
      },
      { ttlMs: 1_000, now: () => clock },
    );

    // 4 sibling OpenUI widgets mounting together fire ONE single RPC call and receive identical data.
    const [a, b, c, d] = await Promise.all([
      load("深圳"),
      load("深圳"),
      load(" 深圳 "),
      load("深圳"),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, { label: "深圳", tempC: 10 });
    assert.equal(b, a);
    assert.equal(c, a);
    assert.equal(d, a);

    // Within TTL: served from cache.
    const cached = await load("深圳");
    assert.equal(calls, 1);
    assert.equal(cached.tempC, 10);

    // After TTL expires: refetches cleanly.
    clock += 1_500;
    const fresh = await load("深圳");
    assert.equal(calls, 2);
    assert.equal(fresh.tempC, 20);

    // Errors are returned cleanly and never cached.
    shouldFail = true;
    const errRes = await load("东京");
    assert.deepEqual(errRes, { ok: false, error: "offline" });
    shouldFail = false;
    const recovered = await load("东京");
    assert.equal(recovered.label, "东京");
    assert.equal(calls, 4);
  });
});
