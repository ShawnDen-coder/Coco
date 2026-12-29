import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  PRESET_CITIES,
  WEATHER_OPENUI_COMPONENTS,
} from "./contract.js";

const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const PREVIEW_TTL_MS = 5 * 60_000;
const MAX_PREVIEWS = 100;
const COORD_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

const WMO_WEATHER_LABELS = new Map([
  [0, "晴"],
  [1, "大部晴朗"],
  [2, "多云"],
  [3, "阴"],
  [45, "雾"],
  [48, "冻雾"],
  [51, "小毛毛雨"],
  [53, "毛毛雨"],
  [55, "强毛毛雨"],
  [56, "冻毛毛雨"],
  [57, "强冻毛毛雨"],
  [61, "小雨"],
  [63, "中雨"],
  [65, "大雨"],
  [66, "冻雨"],
  [67, "强冻雨"],
  [71, "小雪"],
  [73, "中雪"],
  [75, "大雪"],
  [77, "米雪"],
  [80, "小阵雨"],
  [81, "阵雨"],
  [82, "强阵雨"],
  [85, "小阵雪"],
  [86, "强阵雪"],
  [95, "雷阵雨"],
  [96, "雷阵雨伴小冰雹"],
  [99, "雷阵雨伴冰雹"],
]);

function wmoToLabel(code) {
  if (typeof code !== "number" || !Number.isFinite(code)) return "未知";
  return WMO_WEATHER_LABELS.get(code) ?? `天气代码 ${code}`;
}

function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) return { success: false, error: { message: result.message } };
      return { success: true, data: result.data };
    },
  };
}

function validateAlertThresholds(raw) {
  const city = typeof raw.city === "string" ? raw.city.trim() : "";
  if (!city) return { ok: false, message: "请输入城市名（如 上海 / Beijing / Tokyo）" };
  const minTempC = Number(raw.minTempC);
  const maxTempC = Number(raw.maxTempC);
  const rainThresholdPct = Number(raw.rainThresholdPct);
  if (![minTempC, maxTempC, rainThresholdPct].every(Number.isFinite)) {
    return { ok: false, message: "阈值必须为有效数字" };
  }
  if (minTempC >= maxTempC) {
    return { ok: false, message: "低温阈值必须小于高温阈值" };
  }
  if (rainThresholdPct < 0 || rainThresholdPct > 100) {
    return { ok: false, message: "降水概率阈值必须在 0–100 之间" };
  }
  return { ok: true, data: { city, minTempC, maxTempC, rainThresholdPct } };
}

function hashAlertPayload(cityKey, minTempC, maxTempC, rainThresholdPct) {
  return createHash("sha256")
    .update(JSON.stringify({ cityKey, minTempC, maxTempC, rainThresholdPct }))
    .digest("hex")
    .slice(0, 16);
}

function buildAlertDiffs(targetUri, current, next) {
  return [
    { targetUri, field: "minTempC", before: current?.minTempC ?? null, after: next.minTempC },
    { targetUri, field: "maxTempC", before: current?.maxTempC ?? null, after: next.maxTempC },
    {
      targetUri,
      field: "rainThresholdPct",
      before: current?.rainThresholdPct ?? null,
      after: next.rainThresholdPct,
    },
  ];
}

function createAbortSignal(callerSignal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  if (!callerSignal) return timeout;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

function normalizeCityKey(name) {
  const preset = findPresetCity(name);
  return preset ? preset.city.toLowerCase() : name.trim().toLowerCase();
}

function findPresetCity(raw) {
  const key = raw.trim().toLowerCase();
  return (
    PRESET_CITIES.find((item) => item.city.toLowerCase() === key || item.label === raw.trim()) ??
    null
  );
}

function loadPersistedAlerts(filePath) {
  if (!filePath || !existsSync(filePath)) return new Map();
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    const items = Array.isArray(raw?.alerts) ? raw.alerts : [];
    const map = new Map();
    for (const item of items) {
      if (item && typeof item.city === "string" && typeof item.id === "number") {
        map.set(normalizeCityKey(item.city), item);
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

function savePersistedAlerts(filePath, alertsMap) {
  if (!filePath) return;
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(
    tmp,
    `${JSON.stringify({ version: 1, alerts: [...alertsMap.values()] }, null, 2)}\n`,
    "utf8",
  );
  renameSync(tmp, filePath);
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatShortTime(raw) {
  if (typeof raw !== "string") return "";
  const idx = raw.indexOf("T");
  return idx === -1 ? raw : raw.slice(idx + 1, idx + 6);
}

function formatHourLabel(raw) {
  if (typeof raw !== "string") return "";
  const idx = raw.indexOf("T");
  const hh = idx === -1 ? raw.slice(0, 2) : raw.slice(idx + 1, idx + 3);
  return hh ? `${hh}时` : "";
}

function formatWeekdayLabel(dateStr, index) {
  if (index === 0) return "今天";
  if (typeof dateStr !== "string") return "";
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const dayIdx = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
  return WEEKDAY_LABELS[dayIdx] ?? dateStr;
}

function resolveFallbackIsDay(timeStr, sunriseStr, sunsetStr) {
  const hhmm = formatShortTime(timeStr);
  const rise = formatShortTime(sunriseStr);
  const set = formatShortTime(sunsetStr);
  if (!hhmm || !rise || !set) return true;
  return hhmm >= rise && hhmm < set;
}

function buildHourlySlice(wx, fallbackIsDay) {
  const hourly = wx.hourly;
  if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) return [];
  const curTime = typeof wx.current?.time === "string" ? wx.current.time : "";
  const curPrefix = curTime.slice(0, 13);
  let startIdx = curPrefix ? hourly.time.findIndex((t) => String(t).startsWith(curPrefix)) : 0;
  if (startIdx < 0) startIdx = 0;

  const sunrise0 = wx.daily?.sunrise?.[0];
  const sunset0 = wx.daily?.sunset?.[0];
  const slice = [];
  for (let i = startIdx; i < Math.min(hourly.time.length, startIdx + 24); i += 1) {
    const time = String(hourly.time[i]);
    const code = hourly.weather_code?.[i];
    const isNow = i === startIdx;
    const rawIsDay = hourly.is_day?.[i];
    const isDay =
      typeof rawIsDay === "number"
        ? rawIsDay !== 0
        : isNow
          ? fallbackIsDay
          : resolveFallbackIsDay(time, sunrise0, sunset0);
    slice.push({
      time,
      hour: isNow ? "现在" : formatHourLabel(time),
      tempC: typeof hourly.temperature_2m?.[i] === "number" ? hourly.temperature_2m[i] : null,
      weatherCode: typeof code === "number" ? code : null,
      condition: wmoToLabel(code),
      rainPct:
        typeof hourly.precipitation_probability?.[i] === "number"
          ? hourly.precipitation_probability[i]
          : null,
      isNow,
      isDay,
    });
  }
  return slice;
}

function buildDailyForecastSummary(wx) {
  const daily = wx.daily;
  if (!daily || !Array.isArray(daily.time)) return [];
  const rows = [];
  for (let i = 0; i < daily.time.length; i += 1) {
    const code = daily.weather_code?.[i];
    rows.push({
      date: daily.time[i],
      weekday: formatWeekdayLabel(daily.time[i], i),
      lowC: typeof daily.temperature_2m_min?.[i] === "number" ? daily.temperature_2m_min[i] : null,
      highC: typeof daily.temperature_2m_max?.[i] === "number" ? daily.temperature_2m_max[i] : null,
      rainPct:
        typeof daily.precipitation_probability_max?.[i] === "number"
          ? daily.precipitation_probability_max[i]
          : null,
      weatherCode: typeof code === "number" ? code : null,
      condition: wmoToLabel(code),
      windMaxKmh:
        typeof daily.wind_speed_10m_max?.[i] === "number" ? daily.wind_speed_10m_max[i] : null,
      uvMax: typeof daily.uv_index_max?.[i] === "number" ? daily.uv_index_max[i] : null,
      sunrise: formatShortTime(daily.sunrise?.[i]),
      sunset: formatShortTime(daily.sunset?.[i]),
    });
  }
  return rows;
}

function evaluateAlertAgainstWeather(rule, weather) {
  const triggers = [];
  const currentTemp = weather.current?.temperature_2m;
  const currentRain = weather.daily?.precipitation_probability_max?.[0];
  const dayHigh = weather.daily?.temperature_2m_max?.[0];
  const dayLow = weather.daily?.temperature_2m_min?.[0];

  if (typeof currentTemp === "number" && currentTemp <= rule.minTempC) {
    triggers.push(`当前低温 ${currentTemp}℃ ≤ ${rule.minTempC}℃`);
  } else if (typeof dayLow === "number" && dayLow <= rule.minTempC) {
    triggers.push(`今日最低 ${dayLow}℃ ≤ ${rule.minTempC}℃`);
  }

  if (typeof currentTemp === "number" && currentTemp >= rule.maxTempC) {
    triggers.push(`当前高温 ${currentTemp}℃ ≥ ${rule.maxTempC}℃`);
  } else if (typeof dayHigh === "number" && dayHigh >= rule.maxTempC) {
    triggers.push(`今日最高 ${dayHigh}℃ ≥ ${rule.maxTempC}℃`);
  }

  if (typeof currentRain === "number" && currentRain >= rule.rainThresholdPct) {
    triggers.push(`降水概率 ${currentRain}% ≥ ${rule.rainThresholdPct}%`);
  }

  return {
    triggered: triggers.length > 0,
    status: triggers.length > 0 ? "告警中" : "正常",
    triggers,
    latestTempC: currentTemp ?? null,
    latestRainPct: currentRain ?? null,
  };
}

/**
 * Live Open-Meteo weather plugin (zero API key required) with:
 * - Global city geocoding (Chinese/English names or `lat,lon`) + preset coordinate cache
 * - Real current conditions, 7-day forecast (`dataRef` pagination), and multi-city comparison
 * - Persistent threshold alerts stored in host-provided `stateDir` (outside plugin checksum dir)
 * - Live threshold evaluation, mandatory previewToken + diff, and optional exit-7 test flag
 */
export function createWeatherServerFacet(options = {}) {
  const fetchImpl = "fetchImpl" in options ? options.fetchImpl : globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      builder.runsOf({ kind: "url", url: OPEN_METEO_FORECAST_URL });
      builder.runsOf({ kind: "url", url: OPEN_METEO_GEOCODING_URL });
      for (const spec of WEATHER_OPENUI_COMPONENTS) {
        builder.openuiComponent?.(spec);
      }

      const resolvedStateDir = options.stateDir ?? builder.stateDir;
      const alertsFile = resolvedStateDir ? join(resolvedStateDir, "alerts.json") : null;
      const alertsByCity = loadPersistedAlerts(alertsFile);
      let nextAlertId =
        Math.max(0, ...[...alertsByCity.values()].map((item) => Number(item.id) || 0)) + 1;

      const previews = new Map();
      const geocodeCache = new Map();
      const weatherCache = new Map();

      const getAlertByRawCity = (rawCity) => alertsByCity.get(normalizeCityKey(rawCity)) ?? null;

      const computePreimage = (cityKey) =>
        createHash("sha256")
          .update(JSON.stringify(alertsByCity.get(cityKey) ?? null))
          .digest("hex")
          .slice(0, 16);

      const persistAlerts = () => savePersistedAlerts(alertsFile, alertsByCity);

      const prunePreviews = () => {
        const currentMs = now();
        for (const [token, entry] of previews.entries()) {
          if (entry.expiresAt <= currentMs) previews.delete(token);
        }
        while (previews.size >= MAX_PREVIEWS) {
          const oldest = previews.keys().next().value;
          if (!oldest) break;
          previews.delete(oldest);
        }
      };

      const fetchJson = async (url, signal) => {
        if (typeof fetchImpl !== "function") {
          throw new Error("当前运行环境不支持 fetch 网络请求");
        }
        const res = await fetchImpl(url, {
          headers: { accept: "application/json" },
          signal: createAbortSignal(signal),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
        }
        return await res.json();
      };

      const resolveLocation = async (rawInput, signal) => {
        const text = String(rawInput ?? "").trim();
        if (!text) throw new Error("城市名不能为空");

        const coordMatch = text.match(COORD_RE);
        if (coordMatch) {
          const lat = Number(coordMatch[1]);
          const lon = Number(coordMatch[2]);
          if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
            return {
              city: `${lat.toFixed(2)},${lon.toFixed(2)}`,
              label: `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
              lat,
              lon,
              country: "",
            };
          }
        }

        const preset = findPresetCity(text);
        if (preset) return preset;

        const cacheKey = normalizeCityKey(text);
        const cached = geocodeCache.get(cacheKey);
        if (cached && cached.expiresAt > now()) {
          return cached.value;
        }

        const url = `${OPEN_METEO_GEOCODING_URL}v1/search?name=${encodeURIComponent(text)}&count=1&language=zh&format=json`;
        const payload = await fetchJson(url, signal);
        const hit = Array.isArray(payload?.results) ? payload.results[0] : null;
        if (!hit || typeof hit.latitude !== "number" || typeof hit.longitude !== "number") {
          throw new Error(`未找到城市「${text}」，请尝试更完整的中英文城市名或「纬度,经度」`);
        }

        const location = {
          city: String(hit.name || text),
          label: String(hit.name || text),
          lat: hit.latitude,
          lon: hit.longitude,
          country: typeof hit.country === "string" ? hit.country : "",
        };
        geocodeCache.set(cacheKey, { value: location, expiresAt: now() + GEOCODE_CACHE_TTL_MS });
        return location;
      };

      const fetchForecast = async (location, days, signal, opts = {}) => {
        const includeHourly = Boolean(opts.includeHourly);
        const cacheKey = `${location.lat.toFixed(3)},${location.lon.toFixed(3)}:${days}:${includeHourly ? "h" : "d"}`;
        const cached = weatherCache.get(cacheKey);
        if (cached && cached.expiresAt > now()) {
          return cached.value;
        }

        const params = new URLSearchParams({
          latitude: String(location.lat),
          longitude: String(location.lon),
          current:
            "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure,is_day",
          daily:
            "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset",
          timezone: "auto",
          forecast_days: String(days),
        });
        if (includeHourly) {
          params.set("hourly", "temperature_2m,weather_code,precipitation_probability,is_day");
        }
        const url = `${OPEN_METEO_FORECAST_URL}v1/forecast?${params.toString()}`;
        const data = await fetchJson(url, signal);
        const entry = {
          ...data,
          fetchedAt: new Date(now()).toISOString(),
        };
        weatherCache.set(cacheKey, { value: entry, expiresAt: now() + cacheTtlMs });
        return entry;
      };

      builder.operation({
        operationId: OP_CURRENT,
        description:
          "查询全球任意城市的实时天气（Open-Meteo 实时数据，支持中英文城市名或纬度,经度）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["city"],
          properties: {
            city: {
              type: "string",
              description: "城市名，如 上海 / Beijing / Tokyo / 31.23,121.47",
            },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city = typeof raw.city === "string" ? raw.city.trim() : "";
          if (!city) return { ok: false, message: "请输入城市名" };
          return { ok: true, data: { city } };
        }),
        preview: async (input) => ({
          targetUris: [`coco:${PLUGIN_NAME}:City/${input.city}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          try {
            const loc = await resolveLocation(input.city, ctx?.signal);
            const wx = await fetchForecast(loc, 7, ctx?.signal, { includeHourly: true });
            const cur = wx.current ?? {};
            const condition = wmoToLabel(cur.weather_code);
            const isDay =
              typeof cur.is_day === "number"
                ? cur.is_day !== 0
                : resolveFallbackIsDay(
                    cur.time ?? "",
                    wx.daily?.sunrise?.[0],
                    wx.daily?.sunset?.[0],
                  );
            const sunrise = formatShortTime(wx.daily?.sunrise?.[0]);
            const sunset = formatShortTime(wx.daily?.sunset?.[0]);
            const weatherWidget = {
              city: loc.city,
              label: loc.label,
              country: loc.country,
              lat: loc.lat,
              lon: loc.lon,
              tempC: typeof cur.temperature_2m === "number" ? cur.temperature_2m : null,
              apparentTempC:
                typeof cur.apparent_temperature === "number" ? cur.apparent_temperature : null,
              humidity:
                typeof cur.relative_humidity_2m === "number" ? cur.relative_humidity_2m : null,
              precipitationMm: typeof cur.precipitation === "number" ? cur.precipitation : 0,
              rainPct:
                typeof wx.daily?.precipitation_probability_max?.[0] === "number"
                  ? wx.daily.precipitation_probability_max[0]
                  : null,
              pressureHpa: typeof cur.surface_pressure === "number" ? cur.surface_pressure : null,
              windKmh: typeof cur.wind_speed_10m === "number" ? cur.wind_speed_10m : null,
              windDirectionDeg:
                typeof cur.wind_direction_10m === "number" ? cur.wind_direction_10m : null,
              weatherCode: typeof cur.weather_code === "number" ? cur.weather_code : null,
              condition,
              isDay,
              observedAt: cur.time ?? wx.fetchedAt,
              lowC:
                typeof wx.daily?.temperature_2m_min?.[0] === "number"
                  ? wx.daily.temperature_2m_min[0]
                  : null,
              highC:
                typeof wx.daily?.temperature_2m_max?.[0] === "number"
                  ? wx.daily.temperature_2m_max[0]
                  : null,
              uvMax:
                typeof wx.daily?.uv_index_max?.[0] === "number" ? wx.daily.uv_index_max[0] : null,
              sunrise,
              sunset,
              hourly: buildHourlySlice(wx, isDay),
              daily: buildDailyForecastSummary(wx),
              source: "Open-Meteo (live)",
            };
            return {
              outcome: "confirmed",
              data: {
                type: "CityWeather",
                id: loc.city,
                城市: loc.country ? `${loc.label} (${loc.country})` : loc.label,
                温度: `${cur.temperature_2m ?? "—"}℃`,
                体感温度: `${cur.apparent_temperature ?? "—"}℃`,
                天气: condition,
                湿度: `${cur.relative_humidity_2m ?? "—"}%`,
                风速: `${cur.wind_speed_10m ?? "—"} km/h`,
                降水量: `${cur.precipitation ?? 0} mm`,
                气压: `${cur.surface_pressure ?? "—"} hPa`,
                今日温差: `${wx.daily?.temperature_2m_min?.[0] ?? "—"}–${wx.daily?.temperature_2m_max?.[0] ?? "—"}℃`,
                降水概率: `${wx.daily?.precipitation_probability_max?.[0] ?? "—"}%`,
                日出日落: `${sunrise} / ${sunset}`,
                观测时间: cur.time ?? wx.fetchedAt,
                坐标: `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`,
                数据源: "Open-Meteo (live)",
              },
              details: {
                weatherWidget,
                uiHint: {
                  view: "record",
                  pinned: true,
                  title: `${loc.label} · 实时天气`,
                  system: PLUGIN_NAME,
                  operationId: OP_CURRENT,
                  retryReadParams: { city: input.city },
                },
              },
            };
          } catch (err) {
            return {
              outcome: "rejected",
              errorMessage: `获取实时天气失败：${err instanceof Error ? err.message : String(err)}`,
            };
          }
        },
      });

      builder.operation({
        operationId: OP_FORECAST,
        description:
          "查询单城市 7 日预报（含最高/最低温、降水概率、风速、紫外线 uvMax、日出日落；省略 city 查看 5 个主要城市未来 5 日预报，支持 dataRef 分页）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          properties: {
            city: { type: "string", description: "可选城市名（如 上海 / Shenzhen / London）" },
            days: { type: "integer", minimum: 1, maximum: 7 },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city =
            typeof raw.city === "string" && raw.city.trim() ? raw.city.trim() : undefined;
          const daysRaw = raw.days === undefined ? (city ? 7 : 5) : Number(raw.days);
          const days = Number.isInteger(daysRaw) ? Math.max(1, Math.min(7, daysRaw)) : city ? 7 : 5;
          return { ok: true, data: { city, days } };
        }),
        preview: async (input) => ({
          targetUris: [`coco:${PLUGIN_NAME}:forecast/${input.city ?? "default"}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          try {
            const targets = input.city ? [input.city] : DEFAULT_COMPARE_CITIES;
            const rows = [];
            let seq = 1;
            const fetchedAtList = [];
            for (const name of targets) {
              const loc = await resolveLocation(name, ctx?.signal);
              const wx = await fetchForecast(loc, input.days, ctx?.signal);
              fetchedAtList.push(wx.fetchedAt);
              const daily = wx.daily ?? {};
              const times = Array.isArray(daily.time) ? daily.time : [];
              for (let i = 0; i < times.length; i += 1) {
                rows.push({
                  type: "WeatherDay",
                  id: seq++,
                  cityRef: `City/${loc.city}`,
                  city: loc.label,
                  date: times[i],
                  lowC: daily.temperature_2m_min?.[i] ?? null,
                  highC: daily.temperature_2m_max?.[i] ?? null,
                  rainPct: daily.precipitation_probability_max?.[i] ?? null,
                  windMaxKmh: daily.wind_speed_10m_max?.[i] ?? null,
                  uvMax: daily.uv_index_max?.[i] ?? null,
                  condition: wmoToLabel(daily.weather_code?.[i]),
                  sunrise: formatShortTime(daily.sunrise?.[i]),
                  sunset: formatShortTime(daily.sunset?.[i]),
                });
              }
            }
            return {
              outcome: "confirmed",
              data: {
                records: rows,
                source: "open-meteo",
                fetchedAt: fetchedAtList[0] ?? new Date(now()).toISOString(),
              },
              details: {
                uiHint: {
                  view: "table",
                  pinned: true,
                  title: input.city
                    ? `${input.city} ${input.days} 日天气预报`
                    : `主要城市 ${input.days} 日天气预报`,
                  system: PLUGIN_NAME,
                  operationId: OP_FORECAST,
                  statusField: "condition",
                  entityRefField: "cityRef",
                  retryReadParams: { city: input.city, days: input.days },
                  columns: [
                    { key: "city", label: "城市" },
                    { key: "date", label: "日期" },
                    { key: "lowC", label: "最低℃" },
                    { key: "highC", label: "最高℃" },
                    { key: "rainPct", label: "降水%" },
                    { key: "windMaxKmh", label: "风速" },
                    { key: "uvMax", label: "UV" },
                    { key: "condition", label: "天气" },
                  ],
                },
              },
            };
          } catch (err) {
            return {
              outcome: "rejected",
              errorMessage: `获取天气预报失败：${err instanceof Error ? err.message : String(err)}`,
            };
          }
        },
      });

      builder.operation({
        operationId: OP_COMPARE,
        description: "实时对比多个城市的气温、体感、降水概率、湿度或风速（输出交互式柱状图）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          properties: {
            cities: {
              type: "array",
              items: { type: "string" },
              description: "可选城市列表，默认上海/北京/深圳/成都/杭州",
            },
            metric: {
              type: "string",
              enum: ["tempC", "apparentTempC", "rainPct", "humidity", "windKmh"],
            },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const metric =
            raw.metric === "apparentTempC" ||
            raw.metric === "rainPct" ||
            raw.metric === "humidity" ||
            raw.metric === "windKmh"
              ? raw.metric
              : "tempC";
          const rawCities = Array.isArray(raw.cities)
            ? raw.cities
                .filter((c) => typeof c === "string" && c.trim().length > 0)
                .map((c) => c.trim())
                .slice(0, 12)
            : [];
          return {
            ok: true,
            data: { metric, cities: rawCities.length > 0 ? rawCities : DEFAULT_COMPARE_CITIES },
          };
        }),
        preview: async () => ({
          targetUris: [`coco:${PLUGIN_NAME}:compare/multi`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          const metricLabels = {
            tempC: "城市实时气温 (℃)",
            apparentTempC: "城市体感温度 (℃)",
            rainPct: "今日降水概率 (%)",
            humidity: "城市相对湿度 (%)",
            windKmh: "城市实时风速 (km/h)",
          };
          const metricUnits = {
            tempC: "℃",
            apparentTempC: "℃",
            rainPct: "%",
            humidity: "%",
            windKmh: "km/h",
          };
          try {
            const rows = [];
            for (const name of input.cities) {
              const loc = await resolveLocation(name, ctx?.signal);
              const wx = await fetchForecast(loc, 1, ctx?.signal);
              const cur = wx.current ?? {};
              const valueMap = {
                tempC: cur.temperature_2m ?? 0,
                apparentTempC: cur.apparent_temperature ?? 0,
                rainPct: wx.daily?.precipitation_probability_max?.[0] ?? 0,
                humidity: cur.relative_humidity_2m ?? 0,
                windKmh: cur.wind_speed_10m ?? 0,
              };
              rows.push({
                city: loc.label,
                value: Number(valueMap[input.metric]) || 0,
                condition: wmoToLabel(cur.weather_code),
              });
            }
            return {
              outcome: "confirmed",
              data: { records: rows, source: "open-meteo" },
              details: {
                uiHint: {
                  view: "chart",
                  pinned: true,
                  title: metricLabels[input.metric],
                  system: PLUGIN_NAME,
                  operationId: OP_COMPARE,
                  labelField: "city",
                  valueFields: ["value"],
                  unit: metricUnits[input.metric],
                  retryReadParams: { metric: input.metric, cities: input.cities },
                },
              },
            };
          } catch (err) {
            return {
              outcome: "rejected",
              errorMessage: `获取多城市对比失败：${err instanceof Error ? err.message : String(err)}`,
            };
          }
        },
      });

      builder.operation({
        operationId: OP_ALERTS,
        description: "列出已保存的天气预警规则，并基于 Open-Meteo 实时评估是否触发告警",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          properties: {
            city: { type: "string", description: "可选按城市筛选" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => ({
          ok: true,
          data: {
            city: typeof raw.city === "string" && raw.city.trim() ? raw.city.trim() : undefined,
          },
        })),
        preview: async () => ({
          targetUris: [`coco:${PLUGIN_NAME}:alerts/all`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          const allRules = [...alertsByCity.values()].filter((rule) =>
            input.city
              ? normalizeCityKey(rule.city) === normalizeCityKey(input.city) ||
                rule.label === input.city
              : true,
          );
          const records = [];
          for (const rule of allRules) {
            let evaluation = {
              triggered: false,
              status: "待获取",
              triggers: [],
              latestTempC: null,
              latestRainPct: null,
            };
            try {
              const loc = await resolveLocation(rule.city, ctx?.signal);
              const wx = await fetchForecast(loc, 1, ctx?.signal);
              evaluation = evaluateAlertAgainstWeather(rule, wx);
            } catch (err) {
              evaluation = {
                triggered: false,
                status: "拉取失败",
                triggers: [err instanceof Error ? err.message : String(err)],
                latestTempC: null,
                latestRainPct: null,
              };
            }
            records.push({
              ...rule,
              status: evaluation.status,
              triggered: evaluation.triggered,
              summary: evaluation.triggers.length > 0 ? evaluation.triggers.join("；") : "未触发",
              latestTempC: evaluation.latestTempC,
              latestRainPct: evaluation.latestRainPct,
            });
          }
          return {
            outcome: "confirmed",
            data: { records, persisted: Boolean(alertsFile) },
            details: {
              uiHint: {
                view: "table",
                pinned: true,
                title: "天气预警规则（实时评估）",
                system: PLUGIN_NAME,
                operationId: OP_ALERTS,
                statusField: "status",
                columns: [
                  { key: "city", label: "城市" },
                  { key: "status", label: "状态" },
                  { key: "latestTempC", label: "实时℃" },
                  { key: "latestRainPct", label: "降水%" },
                  { key: "minTempC", label: "低温阈值" },
                  { key: "maxTempC", label: "高温阈值" },
                  { key: "rainThresholdPct", label: "降水阈值" },
                  { key: "summary", label: "触发说明" },
                ],
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_PREVIEW_ALERT,
        description: "预演天气预警阈值变更（生成 Diff、preimageHash 与一次性 previewToken）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["city", "minTempC", "maxTempC", "rainThresholdPct"],
          properties: {
            city: { type: "string" },
            minTempC: { type: "number" },
            maxTempC: { type: "number" },
            rainThresholdPct: { type: "number", minimum: 0, maximum: 100 },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema(validateAlertThresholds),
        preview: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const current = getAlertByRawCity(input.city);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}`;
          return {
            targetUris: [targetUri],
            preimageHash: computePreimage(cityKey),
            diffs: buildAlertDiffs(targetUri, current, input),
            affectedRows: 1,
          };
        },
        execute: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const current = getAlertByRawCity(input.city);
          const preimageHash = computePreimage(cityKey);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}`;
          prunePreviews();
          const previewToken = randomUUID();
          previews.set(previewToken, {
            hash: hashAlertPayload(cityKey, input.minTempC, input.maxTempC, input.rainThresholdPct),
            preimageHash,
            expiresAt: now() + PREVIEW_TTL_MS,
          });
          const diffs = buildAlertDiffs(targetUri, current, input);
          return {
            outcome: "confirmed",
            data: { records: diffs, previewToken, preimageHash },
            details: {
              diffs,
              uiHint: {
                view: "diff",
                pinned: true,
                title: `预演预警规则：${input.city}`,
                system: PLUGIN_NAME,
                operationId: OP_PREVIEW_ALERT,
                preimageHash,
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_SET_ALERT,
        description: "保存天气预警规则（必须携带有效 previewToken；写入插件独立状态目录）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        parameterSchema: {
          type: "object",
          required: ["city", "minTempC", "maxTempC", "rainThresholdPct", "previewToken"],
          properties: {
            city: { type: "string" },
            minTempC: { type: "number" },
            maxTempC: { type: "number" },
            rainThresholdPct: { type: "number", minimum: 0, maximum: 100 },
            previewToken: { type: "string" },
            simulateUnknown: { type: "boolean" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const base = validateAlertThresholds(raw);
          if (!base.ok) return base;
          const previewToken = typeof raw.previewToken === "string" ? raw.previewToken.trim() : "";
          if (!previewToken) {
            return { ok: false, message: "请先执行预览 Diff（缺少 previewToken）" };
          }
          return {
            ok: true,
            data: {
              ...base.data,
              previewToken,
              simulateUnknown: raw.simulateUnknown === true,
            },
          };
        }),
        preview: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const current = getAlertByRawCity(input.city);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}`;
          return {
            targetUris: [targetUri],
            preimageHash: computePreimage(cityKey),
            diffs: buildAlertDiffs(targetUri, current, input),
            affectedRows: 1,
          };
        },
        execute: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const saved = previews.get(input.previewToken);
          if (!saved || saved.expiresAt <= now()) {
            previews.delete(input.previewToken);
            return {
              outcome: "rejected",
              errorMessage: "预览令牌无效或已过期，请重新预览。",
            };
          }
          const expectedHash = hashAlertPayload(
            cityKey,
            input.minTempC,
            input.maxTempC,
            input.rainThresholdPct,
          );
          if (saved.hash !== expectedHash || saved.preimageHash !== computePreimage(cityKey)) {
            return {
              outcome: "rejected",
              errorMessage: "规则内容或远端版本已变化，请重新预览 Diff。",
            };
          }
          previews.delete(input.previewToken);

          if (input.simulateUnknown) {
            const recoveryCommand = ["weather", "alerts", "--city", input.city, "--json"];
            return {
              outcome: "unknown",
              errorMessage: "模拟网络中断：未收到预警写入确认（exit 7）",
              recoveryHint: "写入结果不确定，已禁止自动重放。请先通过只读查询核实当前预警列表。",
              details: {
                code: "WRITE_OUTCOME_UNKNOWN",
                recovery: { command: recoveryCommand },
                uiHint: {
                  view: "recovery",
                  pinned: true,
                  title: `预警规则写入待核实：${input.city}`,
                  system: PLUGIN_NAME,
                  operationId: OP_ALERTS,
                  targetUri: `coco:${PLUGIN_NAME}:alert/${cityKey}`,
                  recoveryCommand,
                },
              },
            };
          }

          const preset = findPresetCity(input.city);
          const existing = alertsByCity.get(cityKey);
          const next = {
            type: "WeatherAlert",
            id: existing?.id ?? nextAlertId++,
            city: preset?.city ?? input.city,
            label: preset?.label ?? input.city,
            minTempC: input.minTempC,
            maxTempC: input.maxTempC,
            rainThresholdPct: input.rainThresholdPct,
            updatedAt: new Date(now()).toISOString(),
          };
          alertsByCity.set(cityKey, next);
          persistAlerts();

          return {
            outcome: "confirmed",
            data: next,
            details: {
              uiHint: {
                view: "record",
                pinned: true,
                title: `WeatherAlert/${next.id} · ${next.label}`,
                system: PLUGIN_NAME,
                operationId: OP_ALERTS,
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_DELETE_ALERT,
        description: "删除一条已保存的天气预警规则",
        system: PLUGIN_NAME,
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        parameterSchema: {
          type: "object",
          required: ["city"],
          properties: { city: { type: "string" } },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city = typeof raw.city === "string" ? raw.city.trim() : "";
          if (!city) return { ok: false, message: "请输入要删除的城市名" };
          return { ok: true, data: { city } };
        }),
        preview: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const current = getAlertByRawCity(input.city);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}`;
          return {
            targetUris: [targetUri],
            preimageHash: computePreimage(cityKey),
            diffs: [{ targetUri, field: "rule", before: current, after: null }],
            affectedRows: current ? 1 : 0,
          };
        },
        execute: async (input) => {
          const cityKey = normalizeCityKey(input.city);
          const deleted = alertsByCity.delete(cityKey);
          if (!deleted) {
            return {
              outcome: "rejected",
              errorMessage: `未找到「${input.city}」的预警规则`,
            };
          }
          persistAlerts();
          return {
            outcome: "confirmed",
            data: { deleted: input.city },
          };
        },
      });
    },
  };
}

export const serverFacet = createWeatherServerFacet();
export default serverFacet;
