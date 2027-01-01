import type { Hour, WeatherWidget } from "../contract.js";
import type { Tool } from "./types.js";
export const GLASS_MODULE_STYLE = {
  background: "rgba(255, 255, 255, 0.13)",
  border: "1px solid rgba(255, 255, 255, 0.16)",
  backdropFilter: "blur(16px)",
  WebkitBackdropFilter: "blur(16px)",
};

export const GLASS_INPUT_STYLE = {
  background: "rgba(255, 255, 255, 0.16)",
  border: "1px solid rgba(255, 255, 255, 0.24)",
  color: "#FFFFFF",
};

/**
 * Resolve weather condition + day/night into an iOS Weather inspired sky palette.
 */
export function getWeatherTheme(weatherCode: unknown, isDay = true) {
  const code = typeof weatherCode === "number" ? weatherCode : 2;
  if (code >= 95) {
    return {
      kind: "thunder",
      background:
        "radial-gradient(circle at 82% 14%, rgba(168,155,255,0.22), transparent 46%), linear-gradient(160deg, #1d2238 0%, #2e3554 52%, #474d6e 100%)",
      accent: "#facc15",
    };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return {
      kind: "snow",
      background: isDay
        ? "radial-gradient(circle at 80% 10%, rgba(255,255,255,0.34), transparent 44%), linear-gradient(160deg, #547494 0%, #7a98b6 54%, #adc3d8 100%)"
        : "radial-gradient(circle at 80% 12%, rgba(186,214,255,0.18), transparent 46%), linear-gradient(160deg, #1f2e45 0%, #304561 55%, #49607e 100%)",
      accent: "#bae6fd",
    };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return {
      kind: "rain",
      background: isDay
        ? "radial-gradient(circle at 84% 12%, rgba(147,197,253,0.22), transparent 44%), linear-gradient(160deg, #273c56 0%, #3b5572 52%, #526f8d 100%)"
        : "radial-gradient(circle at 82% 14%, rgba(125,165,220,0.16), transparent 44%), linear-gradient(160deg, #111b2a 0%, #1d2d44 54%, #2d425e 100%)",
      accent: "#7dd3fc",
    };
  }
  if (code === 45 || code === 48) {
    return {
      kind: "fog",
      background: isDay
        ? "radial-gradient(circle at 75% 18%, rgba(255,255,255,0.28), transparent 48%), linear-gradient(160deg, #637382 0%, #7f8f9e 54%, #a3b1bd 100%)"
        : "radial-gradient(circle at 75% 18%, rgba(180,196,212,0.15), transparent 48%), linear-gradient(160deg, #222b36 0%, #33404f 54%, #495768 100%)",
      accent: "#e2e8f0",
    };
  }
  if (code === 0 || code === 1) {
    return isDay
      ? {
          kind: "clear",
          background:
            "radial-gradient(circle at 84% 12%, rgba(255,235,165,0.38), transparent 40%), linear-gradient(160deg, #1f6fd4 0%, #3e93e8 50%, #6cbcf4 100%)",
          accent: "#fde047",
        }
      : {
          kind: "clear",
          background:
            "radial-gradient(circle at 82% 14%, rgba(214,226,255,0.22), transparent 36%), linear-gradient(160deg, #09132b 0%, #13254b 52%, #233b6b 100%)",
          accent: "#e0e7ff",
        };
  }
  if (code === 2) {
    return isDay
      ? {
          kind: "partly_cloudy",
          background:
            "radial-gradient(circle at 84% 12%, rgba(255,240,196,0.28), transparent 42%), linear-gradient(160deg, #3c6ea5 0%, #5e8fbb 52%, #8eb2d1 100%)",
          accent: "#fde68a",
        }
      : {
          kind: "partly_cloudy",
          background:
            "radial-gradient(circle at 82% 14%, rgba(191,210,242,0.18), transparent 40%), linear-gradient(160deg, #131e33 0%, #21324f 52%, #334768 100%)",
          accent: "#cbd5e1",
        };
  }
  return isDay
    ? {
        kind: "cloudy",
        background:
          "radial-gradient(circle at 82% 12%, rgba(255,255,255,0.2), transparent 44%), linear-gradient(160deg, #4b5f74 0%, #64798e 52%, #8397aa 100%)",
        accent: "#e2e8f0",
      }
    : {
        kind: "cloudy",
        background:
          "radial-gradient(circle at 82% 12%, rgba(180,198,220,0.12), transparent 44%), linear-gradient(160deg, #16202e 0%, #243245 52%, #36465b 100%)",
        accent: "#cbd5e1",
      };
}

export function inferCodeFromLabel(label: unknown) {
  const text = typeof label === "string" ? label : "";
  if (text.includes("雷")) return 95;
  if (text.includes("雪")) return 73;
  if (text.includes("雨")) return 61;
  if (text.includes("雾")) return 45;
  if (text.includes("阴")) return 3;
  if (text.includes("多云")) return 2;
  if (text.includes("晴")) return 0;
  return 2;
}

export function formatTemp(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value)}°`;
}

export function formatCompassLabel(deg: unknown) {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return "";
  const dirs = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
  return `${dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8]}风`;
}

export function formatUvLabel(uv: unknown) {
  if (typeof uv !== "number" || !Number.isFinite(uv)) return "—";
  if (uv <= 2) return "低";
  if (uv <= 5) return "中等";
  if (uv <= 7) return "高";
  if (uv <= 10) return "很高";
  return "极强";
}

function parseNumberFromText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/**
 * Compute normalized CSS bar offsets (0–100%) for an iOS-style daily temperature range bar.
 */
export function computeTempRangeBar(
  lowC: number | null,
  highC: number | null,
  weekMin: number,
  weekMax: number,
  currentTempC: number | null = null,
) {
  const safeMin = Number.isFinite(weekMin) ? weekMin : 0;
  const safeMax = Number.isFinite(weekMax) ? weekMax : safeMin + 1;
  const span = Math.max(1, safeMax - safeMin);
  const clampedLow =
    lowC !== null && Number.isFinite(lowC) ? Math.max(safeMin, Math.min(safeMax, lowC)) : safeMin;
  const clampedHigh =
    highC !== null && Number.isFinite(highC)
      ? Math.max(clampedLow, Math.min(safeMax, highC))
      : safeMax;
  const leftPct = ((clampedLow - safeMin) / span) * 100;
  const widthPct = Math.max(8, ((clampedHigh - clampedLow) / span) * 100);
  const adjustedLeftPct = Math.min(leftPct, 100 - widthPct);
  const dotPct =
    typeof currentTempC === "number" && Number.isFinite(currentTempC)
      ? Math.max(0, Math.min(100, ((currentTempC - safeMin) / span) * 100))
      : null;
  return { leftPct: adjustedLeftPct, widthPct, dotPct };
}

// The model receipt carries aligned columns rather than the renderer-only widget payload.
function previewHours(raw: unknown): Hour[] {
  if (!raw || typeof raw !== "object") return [];
  const columns = raw as Record<string, unknown>;
  const times = columns?.time;
  if (
    !Array.isArray(times) ||
    times.length > 48 ||
    !times.every((t) => typeof t === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t))
  )
    return [];
  const metrics: Record<string, (number | null)[]> = {};
  for (const key of ["tempC", "rainPct", "weatherCode", "isDay"]) {
    const values = columns[key];
    if (
      !Array.isArray(values) ||
      values.length !== times.length ||
      !values.every((v) => v === null || Number.isFinite(v))
    )
      return [];
    metrics[key] = values;
  }
  return times.map((time, i) => ({
    time,
    hour:
      i === 0
        ? "现在"
        : time.slice(11, 13) === "00"
          ? time.slice(5, 10)
          : `${time.slice(11, 13)}时`,
    isNow: i === 0,
    tempC: metrics.tempC?.[i] ?? null,
    rainPct: metrics.rainPct?.[i] ?? null,
    weatherCode: metrics.weatherCode?.[i] ?? null,
    isDay: metrics.isDay?.[i] !== 0,
  }));
}

/**
 * Normalize an OP_CURRENT result into the widget data model, falling back gracefully
 * if a server mock returns only `data` without `details.weatherWidget`.
 */
export function parseWidgetFromResult(res: {
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
}): WeatherWidget | null {
  const structured = res?.details?.weatherWidget;
  if (structured && typeof structured === "object") {
    return structured as WeatherWidget;
  }
  const d = res?.data;
  if (!d || typeof d !== "object") return null;
  const rangeParts =
    typeof d.今日温差 === "string"
      ? (d.今日温差.match(/-?\d+(?:\.\d+)?/g) ?? []).map((s) => Number(s))
      : [];
  const sunParts = typeof d.日出日落 === "string" ? d.日出日落.split("/").map((s) => s.trim()) : [];
  return {
    city: typeof d.id === "string" ? d.id : String(d.城市 ?? ""),
    label: typeof d.城市 === "string" ? d.城市.replace(/\s*\(.*\)$/, "") : String(d.id ?? ""),
    country: "",
    tempC: parseNumberFromText(d.温度),
    apparentTempC: parseNumberFromText(d.体感温度),
    humidity: parseNumberFromText(d.湿度),
    precipitationMm: parseNumberFromText(d.降水量) ?? 0,
    rainPct: parseNumberFromText(d.降水概率),
    pressureHpa: parseNumberFromText(d.气压),
    windKmh: parseNumberFromText(d.风速),
    windDirectionDeg: typeof d.windDirectionDeg === "number" ? d.windDirectionDeg : null,
    weatherCode: inferCodeFromLabel(d.天气),
    condition: typeof d.天气 === "string" ? d.天气 : "多云",
    isDay: true,
    observedAt: typeof d.观测时间 === "string" ? d.观测时间 : "",
    lowC: rangeParts[0] ?? null,
    highC: rangeParts[1] ?? null,
    uvMax: typeof d.uvMax === "number" ? d.uvMax : null,
    sunrise: sunParts[0] ?? "",
    sunset: sunParts[1] ?? "",
    hourly: previewHours(d.hourly),
    daily: [],
    source: typeof d.数据源 === "string" ? d.数据源 : "Open-Meteo",
  };
}

/**
 * Extract the queried city from a direct `studio_weather_current` or `cli_call` tool result.
 */
export function extractCityFromTool(tool: Tool) {
  const retryCity = tool?.uiHint?.retryReadParams?.city;
  if (typeof retryCity === "string" && retryCity.trim()) return retryCity.trim();
  if (typeof tool?.argsSummary === "string" && tool.argsSummary.trim()) {
    try {
      const parsed = JSON.parse(tool.argsSummary);
      const argCity = parsed?.city ?? parsed?.params?.city;
      if (typeof argCity === "string" && argCity.trim()) return argCity.trim();
    } catch {
      // Ignore non-JSON argsSummary
    }
  }
  if (typeof tool?.output === "string" && tool.output.trim()) {
    try {
      const parsed = JSON.parse(tool.output);
      const previewCity = parsed?.preview?.id ?? parsed?.preview?.城市;
      if (typeof previewCity === "string" && previewCity.trim()) {
        return previewCity.replace(/\s*\(.*\)$/, "").trim();
      }
    } catch {
      // Ignore non-JSON output
    }
  }
  return undefined;
}
