import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_COMPARE_CITIES,
  OP_ALERTS,
  OP_COMPARE,
  OP_CURRENT,
  OP_DELETE_ALERT,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
  OPEN_METEO_FORECAST_URL,
  OPEN_METEO_GEOCODING_URL,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_OPENUI_COMPONENTS,
} from "../dist/contract.js";
import { createWeatherServerFacet } from "../dist/server.js";

function collectFacet(facet, stateDir) {
  const ops = new Map();
  const runTargets = [];
  const openuiComponents = [];
  facet.declare({
    stateDir,
    operation: (def) => ops.set(def.operationId, def),
    connector: () => {},
    uiAction: () => {},
    openuiComponent: (spec) => openuiComponents.push(spec),
    runsOf: (target) => runTargets.push(target),
    onDispose: () => {},
  });
  return { ops, runTargets, openuiComponents };
}

function makeWeatherPayload(overrides = {}) {
  const hourlyTimes = Array.from({ length: 48 }, (_, i) => {
    const day = i < 24 ? "2026-12-29" : "2026-12-30";
    const hh = String(i % 24).padStart(2, "0");
    return `${day}T${hh}:00`;
  });
  return {
    current: {
      time: "2026-12-29T12:00",
      temperature_2m: 20,
      apparent_temperature: 21,
      relative_humidity_2m: 55,
      precipitation: 0,
      weather_code: 0,
      wind_speed_10m: 12,
      wind_direction_10m: 135,
      surface_pressure: 1015,
      is_day: 1,
      ...(overrides.current ?? {}),
    },
    hourly: {
      time: hourlyTimes,
      temperature_2m: hourlyTimes.map((_, i) => 12 + (i % 12)),
      weather_code: hourlyTimes.map((_, i) => (i % 5 === 0 ? 61 : 0)),
      precipitation_probability: hourlyTimes.map((_, i) => (i % 4) * 20),
      is_day: hourlyTimes.map((_, i) => {
        const hh = i % 24;
        return hh >= 7 && hh < 17 ? 1 : 0;
      }),
      ...(overrides.hourly ?? {}),
    },
    daily: {
      time: [
        "2026-12-29",
        "2026-12-30",
        "2026-12-31",
        "2027-01-01",
        "2027-01-02",
        "2027-01-03",
        "2027-01-04",
      ],
      weather_code: [0, 2, 45, 51, 61, 73, 95],
      temperature_2m_max: [24, 25, 22, 20, 23, 4, 26],
      temperature_2m_min: [15, 16, 12, 11, 14, -2, 17],
      precipitation_probability_max: [10, 20, 5, 40, 60, 30, 85],
      wind_speed_10m_max: [18, 16, 10, 12, 20, 25, 28],
      uv_index_max: [4, 3, 2, 1, 3, 2, 5],
      sunrise: Array(7).fill("2026-12-29T06:50"),
      sunset: Array(7).fill("2026-12-29T17:05"),
      ...(overrides.daily ?? {}),
    },
  };
}

function makeMockFetch({ geocodeResults, weatherByLat, failOnUrl } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, signal: init?.signal });
    if (failOnUrl?.(url)) {
      return { ok: false, status: 503, statusText: "Service Unavailable", json: async () => ({}) };
    }
    if (url.startsWith(OPEN_METEO_GEOCODING_URL)) {
      const parsed = new URL(url);
      const q = parsed.searchParams.get("name") ?? "";
      const results = geocodeResults
        ? geocodeResults(q)
        : [{ name: "苏州", latitude: 31.3, longitude: 120.6, country: "中国" }];
      return { ok: true, json: async () => ({ results }) };
    }
    const parsed = new URL(url);
    const lat = Number(parsed.searchParams.get("latitude"));
    const forecastDays = Number(parsed.searchParams.get("forecast_days") ?? 7);
    const rawPayload = weatherByLat ? weatherByLat(lat, url) : makeWeatherPayload();
    const daily = rawPayload.daily
      ? Object.fromEntries(
          Object.entries(rawPayload.daily).map(([k, v]) => [
            k,
            Array.isArray(v) ? v.slice(0, forecastDays) : v,
          ]),
        )
      : rawPayload.daily;
    return { ok: true, json: async () => ({ ...rawPayload, daily }) };
  };
  return { fetchImpl, calls };
}

async function previewAlert(ops, input) {
  const parsed = ops.get(OP_PREVIEW_ALERT).inputSchema.safeParse(input);
  assert.equal(parsed.success, true, `Expected valid preview input: ${JSON.stringify(input)}`);
  return ops.get(OP_PREVIEW_ALERT).execute(parsed.data);
}

describe("studio.weather serverFacet metadata and policy", () => {
  it("declares canonical risk levels, outbound URLs, and preview shapes for every operation", async () => {
    const facet = createWeatherServerFacet({ fetchImpl: makeMockFetch().fetchImpl });
    assert.equal(facet.name, PLUGIN_NAME);
    assert.equal(facet.version, PLUGIN_VERSION);

    const { ops, runTargets, openuiComponents } = collectFacet(facet);
    assert.deepEqual(runTargets, [
      { kind: "url", url: OPEN_METEO_FORECAST_URL },
      { kind: "url", url: OPEN_METEO_GEOCODING_URL },
    ]);
    assert.deepEqual(
      openuiComponents.map((c) => c.name),
      WEATHER_OPENUI_COMPONENTS.map((c) => c.name),
    );

    const validRisks = new Set(["read", "draft_write", "prod_write", "destructive"]);
    assert.equal(ops.size, 7);
    for (const def of ops.values()) {
      assert.equal(validRisks.has(def.declaredRiskLevel), true, def.operationId);
      assert.equal(def.system, PLUGIN_NAME);
      assert.equal(def.hasWrites, def.declaredRiskLevel !== "read", def.operationId);
    }

    const preview = await ops.get(OP_CURRENT).preview({ city: "Shanghai" });
    assert.ok(Array.isArray(preview.targetUris));
    assert.equal(preview.affectedRows, 0);

    const writePreview = await ops.get(OP_SET_ALERT).preview({
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
      previewToken: "tok",
      simulateUnknown: false,
    });
    assert.equal(writePreview.targetUris[0], "coco:studio.weather:alert/shanghai");
    assert.equal(writePreview.diffs.length, 3);
    assert.equal(writePreview.diffs[0].field, "minTempC");
    assert.equal(writePreview.affectedRows, 1);
  });
});

describe("studio.weather location resolution, geocoding, and caching", () => {
  it("resolves preset aliases, raw coordinates, and out-of-range coordinates safely", async () => {
    const { fetchImpl, calls } = makeMockFetch({
      geocodeResults: (q) => (q === "95,200" ? [] : []),
    });
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    // Preset Chinese/English/whitespace aliases hit forecast API directly (no geocoding).
    const curZh = await ops.get(OP_CURRENT).execute({ city: "  上海  " });
    assert.equal(curZh.outcome, "confirmed");
    assert.equal(curZh.data.id, "Shanghai");
    assert.equal(calls.filter((c) => c.url.startsWith(OPEN_METEO_GEOCODING_URL)).length, 0);

    const curEn = await ops.get(OP_CURRENT).execute({ city: "shanghai" });
    assert.equal(curEn.outcome, "confirmed");
    // Same preset coordinates share weather cache.
    assert.equal(calls.length, 1);

    // Valid negative lat,lon bypasses geocoding and formats cleanly.
    const curCoord = await ops.get(OP_CURRENT).execute({ city: "-33.87, 151.21" });
    assert.equal(curCoord.outcome, "confirmed");
    assert.equal(curCoord.data.坐标, "-33.87, 151.21");
    assert.equal(calls.filter((c) => c.url.startsWith(OPEN_METEO_GEOCODING_URL)).length, 0);

    // Out-of-range coordinate is not blindly sent to forecast API; falls through and fails honestly.
    const badCoord = await ops.get(OP_CURRENT).execute({ city: "95,200" });
    assert.equal(badCoord.outcome, "rejected");
    assert.match(badCoord.errorMessage, /未找到城市/);
  });

  it("caches geocoding and forecast responses and refreshes after TTL expires", async () => {
    let clock = 1_000_000;
    const { fetchImpl, calls } = makeMockFetch({
      geocodeResults: (q) => [{ name: q, latitude: 31.3, longitude: 120.6, country: "中国" }],
    });
    const { ops } = collectFacet(
      createWeatherServerFacet({
        fetchImpl,
        now: () => clock,
        cacheTtlMs: 60_000,
      }),
    );

    const first = await ops.get(OP_FORECAST).execute({ city: "苏州", days: 7 });
    assert.equal(first.outcome, "confirmed");
    assert.equal(calls.length, 2); // 1 geocode + 1 forecast

    // Within TTL: both geocode and forecast served from cache.
    const second = await ops.get(OP_FORECAST).execute({ city: "苏州", days: 7 });
    assert.equal(second.outcome, "confirmed");
    assert.equal(calls.length, 2);

    // Different `days` uses distinct forecast cache key while reusing geocode cache.
    const third = await ops.get(OP_FORECAST).execute({ city: "苏州", days: 3 });
    assert.equal(third.outcome, "confirmed");
    assert.equal(calls.length, 3);

    // After forecast TTL (2 min) but within geocode TTL (24h): refetches forecast only.
    clock += 120_000;
    await ops.get(OP_FORECAST).execute({ city: "苏州", days: 7 });
    assert.equal(calls.length, 4);
    assert.equal(calls.filter((c) => c.url.startsWith(OPEN_METEO_GEOCODING_URL)).length, 1);

    // After geocode TTL (25h): refetches geocoding as well.
    clock += 25 * 60 * 60_000;
    await ops.get(OP_FORECAST).execute({ city: "苏州", days: 7 });
    assert.equal(calls.filter((c) => c.url.startsWith(OPEN_METEO_GEOCODING_URL)).length, 2);
  });
});

describe("studio.weather current, forecast, and compare operations", () => {
  it("returns aligned local hours only on request, preserves missing values and never substitutes past hours", async () => {
    const { fetchImpl, calls } = makeMockFetch({
      weatherByLat: () =>
        makeWeatherPayload({
          current: { time: "2026-12-29T23:45" },
          hourly: { precipitation: Array(24).fill(0), wind_speed_10m: Array(24).fill(9.2) },
        }),
    });
    const op = collectFacet(createWeatherServerFacet({ fetchImpl })).ops.get(OP_CURRENT);
    for (const hours of [0, 49, -1, 1.5, "12", null]) {
      assert.equal(op.inputSchema.safeParse({ city: "深圳", hours }).success, false);
    }
    const city = "深圳";
    const normal = await op.execute({ city });
    assert.equal(normal.data.hourly, undefined);
    const input = op.inputSchema.safeParse({ city, hours: 48 }).data;
    const forecast = await op.execute(input);
    assert.equal(calls.length, 1);
    const query = new URL(calls[0].url).searchParams;
    assert.equal(query.get("timezone"), "auto");
    for (const field of [
      "temperature_2m",
      "precipitation_probability",
      "precipitation",
      "weather_code",
      "wind_speed_10m",
    ])
      assert.ok(query.get("hourly").split(",").includes(field));
    const { hourly } = forecast.data;
    assert.equal(hourly.requestedHours, 48);
    assert.equal(hourly.time.length, 25);
    assert.equal(hourly.time[0], "2026-12-29T23:00");
    assert.equal(hourly.time[1], "2026-12-30T00:00");
    assert.equal(hourly.precipitationMm[0], 0);
    assert.equal(hourly.windKmh[0], 9.2);
    assert.equal(hourly.precipitationMm[1], null);
    assert.equal(hourly.windKmh[1], null);
    assert.deepEqual(forecast.details.uiHint.retryReadParams, input);
    assert.equal((await op.execute({ city, hours: 1 })).data.hourly.time.length, 1);
    const missing = makeMockFetch({
      weatherByLat: () => makeWeatherPayload({ hourly: { time: ["2026-12-29T00:00"] } }),
    });
    const bad = collectFacet(createWeatherServerFacet(missing)).ops.get(OP_CURRENT);
    assert.equal((await bad.execute(input)).outcome, "rejected");
  });

  it("formats current weather fields, WMO codes, missing values, and error cases honestly", async () => {
    const { fetchImpl } = makeMockFetch({
      weatherByLat: (lat) => {
        if (lat > 39) {
          // Beijing: sparse optional fields & unknown WMO code
          return makeWeatherPayload({
            current: {
              temperature_2m: undefined,
              apparent_temperature: undefined,
              relative_humidity_2m: undefined,
              precipitation: undefined,
              weather_code: 999,
              wind_speed_10m: undefined,
              surface_pressure: undefined,
              time: undefined,
            },
          });
        }
        return makeWeatherPayload({
          current: {
            temperature_2m: 28,
            apparent_temperature: 30,
            relative_humidity_2m: 65,
            precipitation: 1.2,
            weather_code: 95,
            wind_speed_10m: 15,
            surface_pressure: 1008,
          },
        });
      },
    });
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    assert.equal(ops.get(OP_CURRENT).inputSchema.safeParse({ city: "   " }).success, false);

    const sh = await ops.get(OP_CURRENT).execute({ city: "上海" });
    assert.equal(sh.outcome, "confirmed");
    assert.equal(sh.data.天气, "雷阵雨");
    assert.equal(sh.data.日出日落, "06:50 / 17:05");
    assert.equal(sh.data.数据源, "Open-Meteo (live)");
    assert.deepEqual(sh.details.uiHint.retryReadParams, { city: "上海" });

    // Structured iOS widget payload carries hourly 24h slice, daily range, UV, wind dir, isDay.
    const widget = sh.details.weatherWidget;
    assert.equal(widget.isDay, true);
    assert.equal(widget.windDirectionDeg, 135);
    assert.equal(widget.uvMax, 4);
    assert.equal(widget.hourly.length, 24);
    assert.equal(widget.hourly[0].hour, "现在");
    assert.equal(widget.hourly[0].isNow, true);
    assert.equal(widget.hourly[1].hour, "13时");
    assert.equal(widget.daily.length, 7);
    assert.equal(widget.daily[0].weekday, "今天");
    assert.equal(widget.daily[1].weekday, "周三");

    const bj = await ops.get(OP_CURRENT).execute({ city: "北京" });
    assert.equal(bj.outcome, "confirmed");
    assert.equal(bj.data.温度, "—℃");
    assert.equal(bj.data.降水量, "0 mm");
    assert.equal(bj.data.天气, "天气代码 999");

    // HTTP 503 fails honestly.
    const httpErr = collectFacet(
      createWeatherServerFacet({ fetchImpl: makeMockFetch({ failOnUrl: () => true }).fetchImpl }),
    );
    const errRes = await httpErr.ops.get(OP_CURRENT).execute({ city: "上海" });
    assert.equal(errRes.outcome, "rejected");
    assert.match(errRes.errorMessage, /HTTP 503/);

    // Missing fetchImpl fails honestly.
    const noFetch = collectFacet(createWeatherServerFacet({ fetchImpl: null }));
    const noFetchRes = await noFetch.ops.get(OP_CURRENT).execute({ city: "上海" });
    assert.equal(noFetchRes.outcome, "rejected");
    assert.match(noFetchRes.errorMessage, /fetch/);
  });

  it("clamps forecast days, translates WMO codes, and supports default 5-city pagination", async () => {
    const { fetchImpl } = makeMockFetch();
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    // Clamping checks
    assert.equal(ops.get(OP_FORECAST).inputSchema.safeParse({ days: 99 }).data.days, 7);
    assert.equal(ops.get(OP_FORECAST).inputSchema.safeParse({ days: 0 }).data.days, 1);
    assert.equal(
      ops.get(OP_FORECAST).inputSchema.safeParse({ city: "上海", days: 2.5 }).data.days,
      7,
    );
    assert.equal(ops.get(OP_FORECAST).inputSchema.safeParse({}).data.days, 5);

    const single = await ops.get(OP_FORECAST).execute({ city: "上海", days: 7 });
    assert.equal(single.outcome, "confirmed");
    assert.equal(single.data.records.length, 7);
    assert.deepEqual(
      single.data.records.map((r) => r.condition),
      ["晴", "多云", "雾", "小毛毛雨", "小雨", "中雪", "雷阵雨"],
    );
    assert.deepEqual(
      single.data.records.map((r) => r.uvMax),
      [4, 3, 2, 1, 3, 2, 5],
    );
    assert.equal(
      single.details.uiHint.columns.some((col) => col.key === "uvMax"),
      true,
    );

    const multi = await ops.get(OP_FORECAST).execute({ city: undefined, days: 5 });
    assert.equal(multi.outcome, "confirmed");
    assert.equal(multi.data.records.length, DEFAULT_COMPARE_CITIES.length * 5);
    assert.equal(multi.details.uiHint.view, "table");
    assert.equal(multi.details.uiHint.statusField, "condition");
    assert.equal(multi.details.uiHint.entityRefField, "cityRef");
    assert.equal(new Set(multi.data.records.map((r) => r.id)).size, 25);
  });

  it("compares cities across all 5 metrics, trims/caps custom cities, and handles invalid metrics", async () => {
    const { fetchImpl } = makeMockFetch({
      weatherByLat: () =>
        makeWeatherPayload({
          current: {
            temperature_2m: -5,
            apparent_temperature: -9,
            relative_humidity_2m: 42,
            wind_speed_10m: 31,
            weather_code: 73,
          },
          daily: {
            precipitation_probability_max: [88],
          },
        }),
    });
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    assert.equal(
      ops.get(OP_COMPARE).inputSchema.safeParse({ metric: "bogus" }).data.metric,
      "tempC",
    );
    const manyCities = Array.from({ length: 20 }, (_, i) => `city${i}`);
    assert.equal(
      ops.get(OP_COMPARE).inputSchema.safeParse({ cities: ["", "  上海  ", ...manyCities] }).data
        .cities.length,
      12,
    );

    const cases = [
      ["tempC", -5, "℃"],
      ["apparentTempC", -9, "℃"],
      ["rainPct", 88, "%"],
      ["humidity", 42, "%"],
      ["windKmh", 31, "km/h"],
    ];
    for (const [metric, expected, expectedUnit] of cases) {
      const res = await ops.get(OP_COMPARE).execute({ metric, cities: ["上海"] });
      assert.equal(res.outcome, "confirmed", metric);
      assert.equal(res.details.uiHint.view, "chart", metric);
      assert.equal(res.details.uiHint.unit, expectedUnit, metric);
      assert.equal(res.data.records[0].value, expected, metric);
    }

    const offline = collectFacet(
      createWeatherServerFacet({
        fetchImpl: async () => {
          throw new Error("timeout");
        },
      }),
    );
    const err = await offline.ops.get(OP_COMPARE).execute({ metric: "tempC", cities: ["上海"] });
    assert.equal(err.outcome, "rejected");
    assert.match(err.errorMessage, /timeout/);
  });
});

describe("studio.weather alerts validation, previewToken security, evaluation, and persistence", () => {
  it("validates alert thresholds strictly and enforces previewToken integrity", async () => {
    let clock = 1_000_000;
    const { fetchImpl } = makeMockFetch();
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl, now: () => clock }));

    // Threshold validation errors
    const invalidInputs = [
      { city: "", minTempC: 5, maxTempC: 35, rainThresholdPct: 70 },
      { city: "上海", minTempC: Number.NaN, maxTempC: 35, rainThresholdPct: 70 },
      { city: "上海", minTempC: 20, maxTempC: 20, rainThresholdPct: 70 },
      { city: "上海", minTempC: 25, maxTempC: 20, rainThresholdPct: 70 },
      { city: "上海", minTempC: 5, maxTempC: 35, rainThresholdPct: -1 },
      { city: "上海", minTempC: 5, maxTempC: 35, rainThresholdPct: 101 },
    ];
    for (const bad of invalidInputs) {
      assert.equal(ops.get(OP_PREVIEW_ALERT).inputSchema.safeParse(bad).success, false);
    }
    assert.equal(
      ops.get(OP_SET_ALERT).inputSchema.safeParse({
        city: "上海",
        minTempC: 5,
        maxTempC: 35,
        rainThresholdPct: 70,
      }).success,
      false,
    );

    // Unknown token rejected
    const badTok = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
      previewToken: "nonexistent",
    });
    assert.equal(badTok.outcome, "rejected");

    // Expired token rejected (> 5 min)
    const expPrev = await previewAlert(ops, {
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
    });
    clock += 6 * 60_000;
    const expRes = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
      previewToken: expPrev.data.previewToken,
    });
    assert.equal(expRes.outcome, "rejected");
    assert.match(expRes.errorMessage, /过期/);

    // Tampered payload rejected
    const p1 = await previewAlert(ops, {
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
    });
    const tampered = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 40,
      rainThresholdPct: 70,
      previewToken: p1.data.previewToken,
    });
    assert.equal(tampered.outcome, "rejected");
    assert.match(tampered.errorMessage, /已变化/);

    // Stale preimage rejected when another write updates the same city alias
    const pA = await previewAlert(ops, {
      city: "上海",
      minTempC: 5,
      maxTempC: 30,
      rainThresholdPct: 60,
    });
    const pB = await previewAlert(ops, {
      city: "Shanghai",
      minTempC: 5,
      maxTempC: 32,
      rainThresholdPct: 60,
    });
    const savedA = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 30,
      rainThresholdPct: 60,
      previewToken: pA.data.previewToken,
    });
    assert.equal(savedA.outcome, "confirmed");
    const staleB = await ops.get(OP_SET_ALERT).execute({
      city: "Shanghai",
      minTempC: 5,
      maxTempC: 32,
      rainThresholdPct: 60,
      previewToken: pB.data.previewToken,
    });
    assert.equal(staleB.outcome, "rejected");
    assert.match(staleB.errorMessage, /已变化/);

    // Single-use token replay rejected
    const replay = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 30,
      rainThresholdPct: 60,
      previewToken: pA.data.previewToken,
    });
    assert.equal(replay.outcome, "rejected");
  });

  it("evicts oldest preview tokens past cap of 100 and never duplicates preset city aliases", async () => {
    const { fetchImpl } = makeMockFetch();
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    const firstPrev = await previewAlert(ops, {
      city: "上海",
      minTempC: 1,
      maxTempC: 30,
      rainThresholdPct: 50,
    });
    for (let i = 0; i < 100; i += 1) {
      await previewAlert(ops, {
        city: "北京",
        minTempC: 1,
        maxTempC: 30 + i,
        rainThresholdPct: 50,
      });
    }
    const evicted = await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 1,
      maxTempC: 30,
      rainThresholdPct: 50,
      previewToken: firstPrev.data.previewToken,
    });
    assert.equal(evicted.outcome, "rejected");

    // Save via Chinese label, update via English name, delete via English name -> single rule!
    const p1 = await previewAlert(ops, {
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
    });
    await ops.get(OP_SET_ALERT).execute({
      city: "上海",
      minTempC: 5,
      maxTempC: 35,
      rainThresholdPct: 70,
      previewToken: p1.data.previewToken,
    });

    const p2 = await previewAlert(ops, {
      city: "Shanghai",
      minTempC: 2,
      maxTempC: 38,
      rainThresholdPct: 60,
    });
    assert.equal(p2.data.records[0].before, 5);
    assert.equal(p2.data.records[0].after, 2);
    await ops.get(OP_SET_ALERT).execute({
      city: "Shanghai",
      minTempC: 2,
      maxTempC: 38,
      rainThresholdPct: 60,
      previewToken: p2.data.previewToken,
    });

    const list = await ops.get(OP_ALERTS).execute({});
    assert.equal(list.data.records.length, 1);
    assert.equal(list.data.records[0].minTempC, 2);

    const byZh = await ops.get(OP_ALERTS).execute({ city: "上海" });
    assert.equal(byZh.data.records.length, 1);

    const del = await ops.get(OP_DELETE_ALERT).execute({ city: "Shanghai" });
    assert.equal(del.outcome, "confirmed");
    assert.equal((await ops.get(OP_ALERTS).execute({})).data.records.length, 0);
  });

  it("evaluates all alert trigger branches (normal, current/daily low & high, rain, partial fetch failure)", async () => {
    const { fetchImpl } = makeMockFetch({
      failOnUrl: (url) => url.includes("latitude=51.5072"), // London fails
      weatherByLat: (lat) => {
        if (lat > 39) {
          // Beijing: normal weather inside thresholds
          return makeWeatherPayload({
            current: { temperature_2m: 20 },
            daily: {
              temperature_2m_min: [15],
              temperature_2m_max: [25],
              precipitation_probability_max: [10],
            },
          });
        }
        if (lat > 31) {
          // Shanghai: daily low & daily high trigger while current is moderate
          return makeWeatherPayload({
            current: { temperature_2m: 20 },
            daily: {
              temperature_2m_min: [2],
              temperature_2m_max: [37],
              precipitation_probability_max: [80],
            },
          });
        }
        // Shenzhen: current low triggers directly
        return makeWeatherPayload({
          current: { temperature_2m: 0 },
          daily: {
            temperature_2m_min: [0],
            temperature_2m_max: [10],
            precipitation_probability_max: [5],
          },
        });
      },
    });
    const { ops } = collectFacet(createWeatherServerFacet({ fetchImpl }));

    for (const rule of [
      { city: "Beijing", minTempC: 5, maxTempC: 35, rainThresholdPct: 70 },
      { city: "Shanghai", minTempC: 5, maxTempC: 35, rainThresholdPct: 70 },
      { city: "Shenzhen", minTempC: 5, maxTempC: 35, rainThresholdPct: 70 },
      { city: "London", minTempC: 5, maxTempC: 35, rainThresholdPct: 70 },
    ]) {
      const p = await previewAlert(ops, rule);
      await ops.get(OP_SET_ALERT).execute({ ...rule, previewToken: p.data.previewToken });
    }

    const res = await ops.get(OP_ALERTS).execute({});
    assert.equal(res.outcome, "confirmed");
    assert.equal(res.data.persisted, false);
    const byCity = Object.fromEntries(res.data.records.map((r) => [r.city, r]));

    assert.equal(byCity.Beijing.status, "正常");
    assert.equal(byCity.Beijing.triggered, false);
    assert.equal(byCity.Beijing.summary, "未触发");

    assert.equal(byCity.Shanghai.status, "告警中");
    assert.match(byCity.Shanghai.summary, /今日最低 2℃ ≤ 5℃/);
    assert.match(byCity.Shanghai.summary, /今日最高 37℃ ≥ 35℃/);
    assert.match(byCity.Shanghai.summary, /降水概率 80% ≥ 70%/);

    assert.equal(byCity.Shenzhen.status, "告警中");
    assert.match(byCity.Shenzhen.summary, /当前低温 0℃ ≤ 5℃/);

    assert.equal(byCity.London.status, "拉取失败");
    assert.equal(byCity.London.triggered, false);
    assert.match(byCity.London.summary, /HTTP 503/);
  });

  it("persists alerts atomically across restarts, avoids ID collisions, recovers from corrupt JSON, and handles delete/exit-7", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "coco-weather-persist-"));
    try {
      const { fetchImpl } = makeMockFetch();
      const first = collectFacet(createWeatherServerFacet({ fetchImpl }), stateDir);

      // Save rule 1
      const p1 = await previewAlert(first.ops, {
        city: "Shanghai",
        minTempC: 5,
        maxTempC: 35,
        rainThresholdPct: 70,
      });
      await first.ops.get(OP_SET_ALERT).execute({
        city: "Shanghai",
        minTempC: 5,
        maxTempC: 35,
        rainThresholdPct: 70,
        previewToken: p1.data.previewToken,
      });

      // Exit-7 simulation does not modify persisted file.
      const pSim = await previewAlert(first.ops, {
        city: "Beijing",
        minTempC: 2,
        maxTempC: 36,
        rainThresholdPct: 60,
      });
      const sim = await first.ops.get(OP_SET_ALERT).execute({
        city: "Beijing",
        minTempC: 2,
        maxTempC: 36,
        rainThresholdPct: 60,
        previewToken: pSim.data.previewToken,
        simulateUnknown: true,
      });
      assert.equal(sim.outcome, "unknown");
      assert.equal(sim.details.uiHint.view, "recovery");
      assert.deepEqual(sim.details.uiHint.recoveryCommand, [
        "weather",
        "alerts",
        "--city",
        "Beijing",
        "--json",
      ]);
      const rawJson = JSON.parse(readFileSync(join(stateDir, "alerts.json"), "utf8"));
      assert.equal(rawJson.alerts.length, 1);

      // Reload assigns nextAlertId > existing max id (no collision).
      const second = collectFacet(createWeatherServerFacet({ fetchImpl }), stateDir);
      const p2 = await previewAlert(second.ops, {
        city: "Beijing",
        minTempC: 2,
        maxTempC: 36,
        rainThresholdPct: 60,
      });
      const saved2 = await second.ops.get(OP_SET_ALERT).execute({
        city: "Beijing",
        minTempC: 2,
        maxTempC: 36,
        rainThresholdPct: 60,
        previewToken: p2.data.previewToken,
      });
      assert.equal(saved2.data.id, 2);

      // Delete missing & empty validation.
      assert.equal(
        second.ops.get(OP_DELETE_ALERT).inputSchema.safeParse({ city: "" }).success,
        false,
      );
      const missingDel = await second.ops.get(OP_DELETE_ALERT).execute({ city: "Paris" });
      assert.equal(missingDel.outcome, "rejected");

      const okDel = await second.ops.get(OP_DELETE_ALERT).execute({ city: "上海" });
      assert.equal(okDel.outcome, "confirmed");
      const third = collectFacet(createWeatherServerFacet({ fetchImpl }), stateDir);
      const afterDel = await third.ops.get(OP_ALERTS).execute({});
      assert.equal(afterDel.data.records.length, 1);
      assert.equal(afterDel.data.records[0].city, "Beijing");

      // Corrupt alerts.json falls back cleanly without throwing.
      const corruptDir = join(stateDir, "corrupt");
      mkdirSync(corruptDir, { recursive: true });
      writeFileSync(join(corruptDir, "alerts.json"), "{not-valid-json", "utf8");
      const corrupt = collectFacet(createWeatherServerFacet({ fetchImpl }), corruptDir);
      const corruptList = await corrupt.ops.get(OP_ALERTS).execute({});
      assert.equal(corruptList.outcome, "confirmed");
      assert.equal(corruptList.data.records.length, 0);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
