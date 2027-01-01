import type { RuntimePluginDeclarationBuilder } from "@coco/plugin-sdk/runtime";
import type { Day, ForecastRow, Hour, Metric, WeatherCalls, WeatherWidget } from "../contract.js";
import {
  DEFAULT_COMPARE_CITIES,
  OP_COMPARE,
  OP_CURRENT,
  OP_FORECAST,
  PLUGIN_NAME,
} from "../contract.js";
import { objectSchema } from "./input.js";
import type { Forecast, WeatherClient } from "./open-meteo.js";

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

function wmoToLabel(code: unknown) {
  if (typeof code !== "number" || !Number.isFinite(code)) return "未知";
  return WMO_WEATHER_LABELS.get(code) ?? `天气代码 ${code}`;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatShortTime(raw: unknown) {
  if (typeof raw !== "string") return "";
  const idx = raw.indexOf("T");
  return idx === -1 ? raw : raw.slice(idx + 1, idx + 6);
}

function formatHourLabel(raw: unknown) {
  if (typeof raw !== "string") return "";
  const idx = raw.indexOf("T");
  const hh = idx === -1 ? raw.slice(0, 2) : raw.slice(idx + 1, idx + 3);
  return hh ? `${hh}时` : "";
}

function formatWeekdayLabel(dateStr: unknown, index: number) {
  if (index === 0) return "今天";
  if (typeof dateStr !== "string") return "";
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const [year = 0, month = 0, day = 0] = parts;
  const dayIdx = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return WEEKDAY_LABELS[dayIdx] ?? dateStr;
}

function resolveFallbackIsDay(timeStr: unknown, sunriseStr: unknown, sunsetStr: unknown) {
  const hhmm = formatShortTime(timeStr);
  const rise = formatShortTime(sunriseStr);
  const set = formatShortTime(sunsetStr);
  if (!hhmm || !rise || !set) return true;
  return hhmm >= rise && hhmm < set;
}

function finiteOrNull(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function buildHourlySlice(wx: Forecast, fallbackIsDay: boolean, hours = 24) {
  const hourly = wx.hourly;
  if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) return [];
  const curTime = typeof wx.current?.time === "string" ? wx.current.time : "";
  const curPrefix = curTime.slice(0, 13);
  const startIdx = curPrefix ? hourly.time.findIndex((t) => String(t).startsWith(curPrefix)) : -1;
  if (startIdx < 0) return [];

  const sunrise0 = wx.daily?.sunrise?.[0];
  const sunset0 = wx.daily?.sunset?.[0];
  const slice: Required<Hour>[] = [];
  for (let i = startIdx; i < Math.min(hourly.time.length, startIdx + hours); i += 1) {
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
      tempC: finiteOrNull(hourly.temperature_2m?.[i]),
      weatherCode: typeof code === "number" ? code : null,
      condition: wmoToLabel(code),
      rainPct: finiteOrNull(hourly.precipitation_probability?.[i]),
      precipitationMm: finiteOrNull(hourly.precipitation?.[i]),
      windKmh: finiteOrNull(hourly.wind_speed_10m?.[i]),
      isNow,
      isDay,
    });
  }
  return slice;
}

function buildDailyForecastSummary(wx: Forecast) {
  const daily = wx.daily;
  if (!daily || !Array.isArray(daily.time)) return [];
  const rows: Day[] = [];
  for (const [i, date] of daily.time.entries()) {
    const code = daily.weather_code?.[i];
    rows.push({
      date,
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

export function declareForecasts(
  builder: RuntimePluginDeclarationBuilder,
  { resolveLocation, fetchForecast }: WeatherClient,
  now: () => number,
) {
  builder.operation<
    WeatherCalls[typeof OP_CURRENT]["input"],
    WeatherCalls[typeof OP_CURRENT]["output"]
  >({
    operationId: OP_CURRENT,
    description:
      "实时天气与未来逐小时预报 (hourly weather forecast)。询问几点下雨或气温、降水概率、降水量、风速的逐时变化时传 hours（1–48），按城市当地时间从当前整点开始。",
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
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 48,
          description: "逐小时预报时长，例如未来两天传 48。仅查询实况时省略。",
        },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const city = typeof raw.city === "string" ? raw.city.trim() : "";
      if (!city) return { ok: false, message: "请输入城市名" };
      const hours = raw.hours;
      if (
        hours !== undefined &&
        (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 48)
      )
        return { ok: false, message: "hours 必须是 1 至 48 的整数" };
      return { ok: true, data: { city, ...(hours === undefined ? {} : { hours }) } };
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
            : resolveFallbackIsDay(cur.time ?? "", wx.daily?.sunrise?.[0], wx.daily?.sunset?.[0]);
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
          humidity: typeof cur.relative_humidity_2m === "number" ? cur.relative_humidity_2m : null,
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
          uvMax: typeof wx.daily?.uv_index_max?.[0] === "number" ? wx.daily.uv_index_max[0] : null,
          sunrise,
          sunset,
          hourly: buildHourlySlice(wx, isDay, input.hours),
          daily: buildDailyForecastSummary(wx),
          source: "Open-Meteo (live)",
        } satisfies WeatherWidget;
        // details.weatherWidget is renderer-only. Put requested hours in data
        // as aligned columns so the model sees the full interval, not five sample rows.
        const rows = weatherWidget.hourly;
        if (input.hours && !rows.length)
          return { outcome: "rejected", errorMessage: "没有可用的逐小时预报，请稍后重试。" };
        const hourly = input.hours
          ? {
              timezone: wx.timezone ?? "local",
              requestedHours: input.hours,
              time: rows.map((r) => r.time),
              tempC: rows.map((r) => r.tempC),
              rainPct: rows.map((r) => r.rainPct),
              precipitationMm: rows.map((r) => r.precipitationMm),
              windKmh: rows.map((r) => r.windKmh),
              weatherCode: rows.map((r) => r.weatherCode),
              isDay: rows.map((r) => Number(r.isDay)),
            }
          : undefined;
        return {
          outcome: "confirmed",
          data: {
            type: "CityWeather",
            windDirectionDeg: weatherWidget.windDirectionDeg,
            uvMax: weatherWidget.uvMax,
            ...(hourly ? { hourly } : {}),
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
              retryReadParams: { city: input.city, ...(input.hours ? { hours: input.hours } : {}) },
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

  builder.operation<{ city?: string; days: number }, WeatherCalls[typeof OP_FORECAST]["output"]>({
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
      const city = typeof raw.city === "string" && raw.city.trim() ? raw.city.trim() : undefined;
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
        const rows: ForecastRow[] = [];
        let seq = 1;
        const fetchedAtList = [];
        for (const name of targets) {
          const loc = await resolveLocation(name, ctx?.signal);
          const wx = await fetchForecast(loc, input.days, ctx?.signal);
          fetchedAtList.push(wx.fetchedAt);
          const daily = wx.daily ?? {};
          const times = Array.isArray(daily.time) ? daily.time : [];
          for (const [i, date] of times.entries()) {
            rows.push({
              type: "WeatherDay",
              id: seq++,
              cityRef: `City/${loc.city}`,
              city: loc.label,
              date,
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

  builder.operation<
    { cities: string[]; metric: Metric },
    WeatherCalls[typeof OP_COMPARE]["output"]
  >({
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
      const metric: Metric =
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
}
