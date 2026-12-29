import {
  OP_ALERTS,
  OP_COMPARE,
  OP_CURRENT,
  OP_DELETE_ALERT,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_BLOCK_LANG,
  WEATHER_OPENUI_COMPONENTS,
} from "./contract.js";

/**
 * Resolve weather condition + day/night into an iOS Weather inspired sky palette.
 */
export function getWeatherTheme(weatherCode, isDay = true) {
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

function parseNumberFromText(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/**
 * Compute normalized CSS bar offsets (0–100%) for an iOS-style daily temperature range bar.
 */
export function computeTempRangeBar(lowC, highC, weekMin, weekMax, currentTempC = null) {
  const safeMin = Number.isFinite(weekMin) ? weekMin : 0;
  const safeMax = Number.isFinite(weekMax) ? weekMax : safeMin + 1;
  const span = Math.max(1, safeMax - safeMin);
  const clampedLow = Number.isFinite(lowC) ? Math.max(safeMin, Math.min(safeMax, lowC)) : safeMin;
  const clampedHigh = Number.isFinite(highC)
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

/**
 * Normalize an OP_CURRENT result into the widget data model, falling back gracefully
 * if a server mock returns only `data` without `details.weatherWidget`.
 */
export function parseWidgetFromResult(res) {
  const structured = res?.details?.weatherWidget;
  if (structured && typeof structured === "object") {
    return structured;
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
    windDirectionDeg: null,
    weatherCode: inferCodeFromLabel(d.天气),
    condition: typeof d.天气 === "string" ? d.天气 : "多云",
    isDay: true,
    observedAt: typeof d.观测时间 === "string" ? d.观测时间 : "",
    lowC: rangeParts.length >= 1 ? rangeParts[0] : null,
    highC: rangeParts.length >= 2 ? rangeParts[1] : null,
    uvMax: null,
    sunrise: sunParts[0] ?? "",
    sunset: sunParts[1] ?? "",
    hourly: [],
    daily: [],
    source: typeof d.数据源 === "string" ? d.数据源 : "Open-Meteo",
  };
}

/**
 * Extract the queried city from a direct `studio_weather_current` or `cli_call` tool result.
 */
export function extractCityFromTool(tool) {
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

function inferCodeFromLabel(label) {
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

function formatTemp(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value)}°`;
}

function formatCompassLabel(deg) {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return "";
  const dirs = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
  return `${dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8]}风`;
}

function formatUvLabel(uv) {
  if (typeof uv !== "number" || !Number.isFinite(uv)) return "—";
  if (uv <= 2) return "低";
  if (uv <= 5) return "中等";
  if (uv <= 7) return "高";
  if (uv <= 10) return "很高";
  return "极强";
}

function parseMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const parts = hhmm.split(":").map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return null;
  return parts[0] * 60 + parts[1];
}

function renderCloudPath(h, fill, opacity = 1) {
  return h("path", {
    d: "M7.5 18.5h10a3.5 3.5 0 0 0 .4-6.98 5 5 0 0 0-9.66-1.26A3.75 3.75 0 0 0 7.5 18.5Z",
    fill,
    fillOpacity: opacity,
  });
}

function renderWeatherIcon(h, weatherCode, isDay = true, size = 20) {
  const { kind } = getWeatherTheme(weatherCode, isDay);
  const svgProps = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    xmlns: "http://www.w3.org/2000/svg",
    "aria-hidden": "true",
    style: { flexShrink: 0 },
  };

  if (kind === "clear" && isDay) {
    return h(
      "svg",
      svgProps,
      h("circle", { cx: "12", cy: "12", r: "5", fill: "#FDE047" }),
      h("path", {
        d: "M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6",
        stroke: "#FEF08A",
        strokeWidth: "1.8",
        strokeLinecap: "round",
      }),
    );
  }

  if (kind === "clear" && !isDay) {
    return h(
      "svg",
      svgProps,
      h("path", {
        d: "M15.8 4.2a7.5 7.5 0 1 0 4 11.1A6.2 6.2 0 0 1 15.8 4.2Z",
        fill: "#E0E7FF",
      }),
      h("circle", { cx: "18.2", cy: "6.4", r: "1", fill: "#FFFFFF", fillOpacity: "0.9" }),
      h("circle", { cx: "19.8", cy: "10", r: "0.75", fill: "#FFFFFF", fillOpacity: "0.7" }),
    );
  }

  if (kind === "partly_cloudy") {
    return h(
      "svg",
      svgProps,
      isDay
        ? h("circle", { cx: "15.5", cy: "8.2", r: "3.7", fill: "#FDE047" })
        : h("path", {
            d: "M16.4 4.4a4.2 4.2 0 1 0 2.3 6.2 3.5 3.5 0 0 1-2.3-6.2Z",
            fill: "#E0E7FF",
          }),
      renderCloudPath(h, "#FFFFFF", 0.96),
    );
  }

  if (kind === "rain") {
    return h(
      "svg",
      svgProps,
      h("g", { transform: "translate(0 -1.5)" }, renderCloudPath(h, "#E2E8F0", 0.95)),
      h("path", {
        d: "M9 18.6l-.9 2.5M12.8 18.6l-.9 2.5M16.6 18.6l-.9 2.5",
        stroke: "#7DD3FC",
        strokeWidth: "1.8",
        strokeLinecap: "round",
      }),
    );
  }

  if (kind === "snow") {
    return h(
      "svg",
      svgProps,
      h("g", { transform: "translate(0 -1.5)" }, renderCloudPath(h, "#F1F5F9", 0.96)),
      h("circle", { cx: "9", cy: "19.8", r: "1.1", fill: "#BAE6FD" }),
      h("circle", { cx: "12.8", cy: "20.8", r: "1.1", fill: "#FFFFFF" }),
      h("circle", { cx: "16.4", cy: "19.5", r: "1.1", fill: "#BAE6FD" }),
    );
  }

  if (kind === "thunder") {
    return h(
      "svg",
      svgProps,
      h("g", { transform: "translate(0 -1.5)" }, renderCloudPath(h, "#CBD5E1", 0.95)),
      h("path", {
        d: "M13 15.8l-2.6 3.7h2.2l-.9 3.1 3.3-4.2h-2.3l.3-2.6Z",
        fill: "#FACC15",
      }),
    );
  }

  if (kind === "fog") {
    return h(
      "svg",
      svgProps,
      h("g", { transform: "translate(0 -2.2)" }, renderCloudPath(h, "#E2E8F0", 0.88)),
      h("path", {
        d: "M6 17.5h12M7.5 20.4h9",
        stroke: "#F1F5F9",
        strokeWidth: "1.7",
        strokeLinecap: "round",
        strokeOpacity: "0.85",
      }),
    );
  }

  return h(
    "svg",
    svgProps,
    h("g", { transform: "translate(2.5 -2.2) scale(0.8)" }, renderCloudPath(h, "#CBD5E1", 0.72)),
    renderCloudPath(h, "#FFFFFF", 0.96),
  );
}

function renderSolarArc(h, sunrise, sunset, observedAt) {
  const riseMin = parseMinutes(sunrise);
  const setMin = parseMinutes(sunset);
  const curPart =
    typeof observedAt === "string" && observedAt.includes("T")
      ? observedAt.split("T")[1]?.slice(0, 5)
      : "";
  const curMin = parseMinutes(curPart);
  let progress = null;
  if (riseMin !== null && setMin !== null && curMin !== null && setMin > riseMin) {
    progress = Math.max(0, Math.min(1, (curMin - riseMin) / (setMin - riseMin)));
  }
  const cx = progress !== null ? 10 + progress * 80 : 50;
  const cy = progress !== null ? 30 - Math.sin(progress * Math.PI) * 21 : 12;

  return h(
    "svg",
    {
      width: "100%",
      height: "38",
      viewBox: "0 0 100 38",
      fill: "none",
      "aria-hidden": "true",
    },
    h("line", {
      x1: "4",
      y1: "30",
      x2: "96",
      y2: "30",
      stroke: "rgba(255,255,255,0.28)",
      strokeWidth: "1",
    }),
    h("path", {
      d: "M10 30 Q 50 -10 90 30",
      stroke: "rgba(255,255,255,0.5)",
      strokeWidth: "1.6",
      strokeDasharray: "3 3",
      fill: "none",
    }),
    progress !== null
      ? h("circle", {
          cx: String(cx),
          cy: String(cy),
          r: "4.2",
          fill: "#FDE047",
          stroke: "rgba(255,255,255,0.9)",
          strokeWidth: "1.4",
        })
      : null,
  );
}

const GLASS_MODULE_STYLE = {
  background: "rgba(255, 255, 255, 0.13)",
  border: "1px solid rgba(255, 255, 255, 0.16)",
  backdropFilter: "blur(16px)",
  WebkitBackdropFilter: "blur(16px)",
};

const GLASS_INPUT_STYLE = {
  background: "rgba(255, 255, 255, 0.16)",
  border: "1px solid rgba(255, 255, 255, 0.24)",
  color: "#FFFFFF",
};

const SHARED_CACHE_TTL_MS = 60_000;

/**
 * Shared in-flight + short-TTL cache so multiple composable weather OpenUI parts
 * rendered inside the same `Card` share a single `OP_CURRENT` request per city.
 */
function createSharedWidgetLoader(invokeOperation, ttlMs = SHARED_CACHE_TTL_MS) {
  const entries = new Map();
  const inFlight = new Map();

  return async (cityName) => {
    const key = String(cityName ?? "")
      .trim()
      .toLowerCase();
    const cached = entries.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.widget;
    }
    const existing = inFlight.get(key);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const res = await invokeOperation(OP_CURRENT, { city: cityName });
        if (res?.outcome === "confirmed") {
          const widget = parseWidgetFromResult(res);
          if (widget) {
            entries.set(key, { widget, expiresAt: Date.now() + ttlMs });
            return widget;
          }
          return null;
        }
        return { ok: false, error: res?.errorMessage || "获取实时天气失败" };
      } catch (err) {
        return { ok: false, error: err?.message || "获取实时天气失败" };
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, promise);
    return promise;
  };
}

function renderRangeBar(h, lowC, highC, minBound, maxBound, curTemp = null) {
  const { leftPct, widthPct, dotPct } = computeTempRangeBar(
    lowC,
    highC,
    minBound,
    maxBound,
    curTemp,
  );
  return h(
    "div",
    {
      className: "relative h-1.5 flex-1 rounded-full",
      style: { background: "rgba(0,0,0,0.18)" },
    },
    h("div", {
      className: "absolute inset-y-0 rounded-full",
      style: {
        left: `${leftPct}%`,
        width: `${widthPct}%`,
        background: "linear-gradient(90deg, #60a5fa 0%, #fbbf24 62%, #fb923c 100%)",
      },
    }),
    dotPct !== null
      ? h("div", {
          className: "absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
          style: {
            left: `${dotPct}%`,
            background: "#FFFFFF",
            boxShadow: "0 0 0 1.5px rgba(0,0,0,0.22)",
          },
        })
      : null,
  );
}

function renderMetricTile(h, key, title, mainVal, subText, visual = null) {
  return h(
    "div",
    {
      key,
      className: "flex flex-col justify-between gap-1.5 rounded-2xl p-2.5",
      style: GLASS_MODULE_STYLE,
    },
    h(
      "div",
      {
        className: "text-[10px] font-medium tracking-[0.04em] uppercase",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      title,
    ),
    h(
      "div",
      { className: "font-sans text-[19px] font-medium leading-tight tabular-nums text-white" },
      mainVal,
    ),
    visual,
    subText
      ? h(
          "div",
          { className: "text-[10.5px] leading-snug", style: { color: "rgba(255,255,255,0.78)" } },
          subText,
        )
      : null,
  );
}

function renderHeroSection(h, widget, isCompact = false) {
  return h(
    "div",
    { className: "flex items-center justify-between gap-4 px-1 pt-1 pb-1" },
    h(
      "div",
      { className: "min-w-0 space-y-0.5" },
      h(
        "div",
        { className: "flex items-center gap-1.5" },
        h("span", { className: "truncate text-[20px] font-semibold tracking-tight" }, widget.label),
        widget.country
          ? h(
              "span",
              { className: "text-[11px]", style: { color: "rgba(255,255,255,0.68)" } },
              widget.country,
            )
          : null,
      ),
      h(
        "div",
        {
          className: `${isCompact ? "text-[44px]" : "text-[52px]"} leading-none font-light tracking-[-0.04em] tabular-nums`,
        },
        formatTemp(widget.tempC),
      ),
    ),
    h(
      "div",
      { className: "flex shrink-0 flex-col items-end gap-1 text-right" },
      renderWeatherIcon(h, widget.weatherCode, widget.isDay !== false, isCompact ? 40 : 48),
      h("div", { className: "text-[13.5px] font-medium" }, widget.condition),
      h(
        "div",
        { className: "text-[12px] tabular-nums", style: { color: "rgba(255,255,255,0.86)" } },
        `最高 ${formatTemp(widget.highC)}  最低 ${formatTemp(widget.lowC)}`,
      ),
      widget.apparentTempC !== null && widget.apparentTempC !== undefined
        ? h(
            "div",
            { className: "text-[11px] tabular-nums", style: { color: "rgba(255,255,255,0.72)" } },
            `体感 ${formatTemp(widget.apparentTempC)}`,
          )
        : null,
    ),
  );
}

function renderHourlyStrip(h, widget, maxHours = 12) {
  const hourlyRows = Array.isArray(widget?.hourly) ? widget.hourly : [];
  if (hourlyRows.length === 0) return null;
  const count = Math.max(1, Math.min(24, Math.round(maxHours)));
  return h(
    "div",
    { className: "rounded-2xl px-3 py-2.5", style: GLASS_MODULE_STYLE },
    h(
      "div",
      {
        className:
          "mb-2 flex items-center justify-between text-[10px] font-medium uppercase tracking-[0.04em]",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      h("span", null, `未来 ${count} 小时`),
      h("span", null, widget.source || "Open-Meteo"),
    ),
    h(
      "div",
      { className: "flex gap-3.5 overflow-x-auto pb-1" },
      ...hourlyRows.slice(0, count).map((item) =>
        h(
          "div",
          {
            key: item.time,
            className:
              "flex min-w-[42px] shrink-0 flex-col items-center gap-1 rounded-xl px-1.5 py-1",
            style: item.isNow ? { background: "rgba(255,255,255,0.18)" } : undefined,
          },
          h(
            "span",
            {
              className: "text-[11px] tabular-nums",
              style: {
                color: item.isNow ? "#FFFFFF" : "rgba(255,255,255,0.82)",
                fontWeight: item.isNow ? 600 : 400,
              },
            },
            item.hour,
          ),
          renderWeatherIcon(h, item.weatherCode, item.isDay !== false, 20),
          h(
            "span",
            {
              className: "min-h-[12px] text-[9.5px] font-medium tabular-nums",
              style: {
                color:
                  typeof item.rainPct === "number" && item.rainPct >= 20
                    ? "#bae6fd"
                    : "transparent",
              },
            },
            typeof item.rainPct === "number" && item.rainPct >= 20 ? `${item.rainPct}%` : "0%",
          ),
          h("span", { className: "text-[13px] font-medium tabular-nums" }, formatTemp(item.tempC)),
        ),
      ),
    ),
  );
}

function renderDailyList(h, widget, maxDays = 7) {
  const dailyRows = Array.isArray(widget?.daily) ? widget.daily : [];
  if (dailyRows.length === 0) return null;
  const count = Math.max(1, Math.min(7, Math.round(maxDays)));
  const visible = dailyRows.slice(0, count);
  const validLows = visible
    .map((r) => r.lowC)
    .filter((n) => typeof n === "number" && Number.isFinite(n));
  const validHighs = visible
    .map((r) => r.highC)
    .filter((n) => typeof n === "number" && Number.isFinite(n));
  const weekMin = validLows.length > 0 ? Math.min(...validLows) : 0;
  const weekMax = validHighs.length > 0 ? Math.max(...validHighs) : weekMin + 1;

  return h(
    "div",
    { className: "rounded-2xl px-3.5 py-2.5", style: GLASS_MODULE_STYLE },
    h(
      "div",
      {
        className: "mb-1.5 text-[10px] font-medium uppercase tracking-[0.04em]",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      `${visible.length} 日预报`,
    ),
    h(
      "div",
      { className: "divide-y divide-white/12" },
      ...visible.map((day, idx) =>
        h(
          "div",
          {
            key: day.date,
            className: "flex items-center gap-3 py-1.5 text-[12px]",
          },
          h("span", { className: "w-9 shrink-0 font-medium" }, day.weekday),
          h(
            "div",
            { className: "flex w-12 shrink-0 items-center gap-1" },
            renderWeatherIcon(h, day.weatherCode, true, 18),
            typeof day.rainPct === "number" && day.rainPct >= 20
              ? h(
                  "span",
                  {
                    className: "text-[9.5px] font-medium tabular-nums",
                    style: { color: "#bae6fd" },
                  },
                  `${day.rainPct}%`,
                )
              : null,
          ),
          h(
            "span",
            {
              className: "w-8 shrink-0 text-right tabular-nums",
              style: { color: "rgba(255,255,255,0.72)" },
            },
            formatTemp(day.lowC),
          ),
          renderRangeBar(h, day.lowC, day.highC, weekMin, weekMax, idx === 0 ? widget.tempC : null),
          h(
            "span",
            { className: "w-8 shrink-0 text-right font-medium tabular-nums" },
            formatTemp(day.highC),
          ),
        ),
      ),
    ),
  );
}

function renderMetricsGrid(h, widget, isCompact = false) {
  return h(
    "div",
    { className: isCompact ? "grid grid-cols-2 gap-2" : "grid grid-cols-2 gap-2 sm:grid-cols-3" },
    renderMetricTile(
      h,
      "feels",
      "体感温度",
      formatTemp(widget.apparentTempC),
      typeof widget.tempC === "number" && typeof widget.apparentTempC === "number"
        ? Math.abs(widget.apparentTempC - widget.tempC) < 1
          ? "与实际气温相近"
          : widget.apparentTempC > widget.tempC
            ? "湿度/日照使体感偏暖"
            : "风寒使体感偏冷"
        : "",
    ),
    renderMetricTile(
      h,
      "humidity",
      "湿度",
      widget.humidity !== null && widget.humidity !== undefined
        ? `${Math.round(widget.humidity)}%`
        : "—",
      `今日降水概率 ${widget.rainPct ?? "—"}%`,
    ),
    renderMetricTile(
      h,
      "wind",
      "风速",
      widget.windKmh !== null && widget.windKmh !== undefined
        ? `${Math.round(widget.windKmh)} km/h`
        : "—",
      formatCompassLabel(widget.windDirectionDeg) || "10m 实时风速",
      typeof widget.windDirectionDeg === "number"
        ? h(
            "div",
            { className: "flex items-center gap-1 text-[10px] text-white/75" },
            h(
              "span",
              {
                style: {
                  display: "inline-block",
                  transform: `rotate(${widget.windDirectionDeg}deg)`,
                },
              },
              "↑",
            ),
            h("span", null, `${Math.round(widget.windDirectionDeg)}°`),
          )
        : null,
    ),
    renderMetricTile(
      h,
      "sun",
      "日出与日落",
      widget.sunrise || "—",
      widget.sunset ? `日落 ${widget.sunset}` : "",
      renderSolarArc(h, widget.sunrise, widget.sunset, widget.observedAt),
    ),
    renderMetricTile(
      h,
      "uv",
      "紫外线指数",
      widget.uvMax !== null && widget.uvMax !== undefined ? String(Math.round(widget.uvMax)) : "—",
      formatUvLabel(widget.uvMax),
      typeof widget.uvMax === "number"
        ? h(
            "div",
            {
              className: "relative h-1.5 w-full rounded-full",
              style: {
                background:
                  "linear-gradient(90deg, #4ade80 0%, #facc15 35%, #fb923c 65%, #ef4444 100%)",
              },
            },
            h("div", {
              className:
                "absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white",
              style: {
                left: `${Math.max(4, Math.min(96, (widget.uvMax / 11) * 100))}%`,
                boxShadow: "0 0 0 1.5px rgba(0,0,0,0.22)",
              },
            }),
          )
        : null,
    ),
    renderMetricTile(
      h,
      "pressure",
      "气压与降水",
      widget.pressureHpa !== null && widget.pressureHpa !== undefined
        ? `${Math.round(widget.pressureHpa)} hPa`
        : "—",
      `当前降水量 ${widget.precipitationMm ?? 0} mm`,
    ),
  );
}

function renderSkyShell(h, widget, body, extraClass = "") {
  const theme = getWeatherTheme(widget?.weatherCode, widget?.isDay !== false);
  return h(
    "div",
    {
      className: `overflow-hidden rounded-[20px] p-3.5 text-white ${extraClass}`.trim(),
      style: {
        background: theme.background,
        boxShadow: "0 10px 26px -12px rgba(15, 23, 42, 0.32), inset 0 1px 0 rgba(255,255,255,0.22)",
      },
    },
    body,
  );
}

function createStandalonePart(React, loadWidgetShared, renderContent) {
  const h = React.createElement;
  return function WeatherPart({ city, options = {} }) {
    const [widget, setWidget] = React.useState(null);
    const [errorMsg, setErrorMsg] = React.useState("");
    const [loading, setLoading] = React.useState(true);

    React.useEffect(() => {
      let cancelled = false;
      setLoading(true);
      setErrorMsg("");
      loadWidgetShared(city).then((res) => {
        if (cancelled) return;
        if (res && typeof res === "object" && res.ok === false) {
          setErrorMsg(res.error || "获取天气失败");
        } else if (res) {
          setWidget(res);
        }
        setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }, [city]);

    if (errorMsg) {
      return renderSkyShell(
        h,
        null,
        h("div", { className: "text-[12px] text-white/90" }, errorMsg),
      );
    }
    if (!widget) {
      return renderSkyShell(
        h,
        null,
        h(
          "div",
          { className: "py-3 text-center text-[12px] text-white/80" },
          loading ? `正在加载 ${city} 天气...` : "暂无数据",
        ),
      );
    }
    const content = renderContent(h, widget, options);
    return content ? renderSkyShell(h, widget, content) : null;
  };
}

function createWeatherWorkbench(React, invokeOperation, loadWidgetShared) {
  const h = React.createElement;

  return function WeatherWorkbench(props = {}) {
    const initialTab = props.initialTab || "current";
    const isCompact = props.compact === true;
    const [tab, setTab] = React.useState(initialTab);
    const [queryCity, setQueryCity] = React.useState(props.city || "上海");
    const [searchOpen, setSearchOpen] = React.useState(false);
    const [widget, setWidget] = React.useState(null);
    const [forecastRows, setForecastRows] = React.useState([]);
    const [forecastCity, setForecastCity] = React.useState(props.city || "");
    const [metric, setMetric] = React.useState("tempC");
    const [chartRows, setChartRows] = React.useState([]);
    const [alerts, setAlerts] = React.useState([]);
    const [alertCity, setAlertCity] = React.useState(props.city || "上海");
    const [minTempC, setMinTempC] = React.useState("5");
    const [maxTempC, setMaxTempC] = React.useState("35");
    const [rainThresholdPct, setRainThresholdPct] = React.useState("70");
    const [preview, setPreview] = React.useState(null);
    const [statusMsg, setStatusMsg] = React.useState("");
    const [errorMsg, setErrorMsg] = React.useState("");
    const [busy, setBusy] = React.useState(false);

    const loadCurrent = React.useCallback(async (cityName) => {
      setBusy(true);
      setErrorMsg("");
      try {
        const res = await loadWidgetShared(cityName);
        if (res && typeof res === "object" && res.ok === false) {
          setErrorMsg(res.error || "获取实时天气失败");
        } else if (res) {
          setWidget(res);
          setSearchOpen(false);
        }
      } finally {
        setBusy(false);
      }
    }, []);

    const loadForecast = React.useCallback(async (cityName) => {
      setBusy(true);
      setErrorMsg("");
      try {
        const res = await invokeOperation(
          OP_FORECAST,
          cityName.trim() ? { city: cityName.trim(), days: 7 } : { days: 5 },
        );
        if (res?.outcome === "confirmed") {
          setForecastRows(res.data?.records ?? []);
        } else {
          setErrorMsg(res?.errorMessage || "获取天气预报失败");
        }
      } catch (err) {
        setErrorMsg(err?.message || "获取天气预报失败");
      } finally {
        setBusy(false);
      }
    }, []);

    const loadCompare = React.useCallback(async (targetMetric) => {
      setBusy(true);
      setErrorMsg("");
      try {
        const res = await invokeOperation(OP_COMPARE, { metric: targetMetric });
        if (res?.outcome === "confirmed") {
          setChartRows(res.data?.records ?? []);
        } else {
          setErrorMsg(res?.errorMessage || "获取城市对比失败");
        }
      } catch (err) {
        setErrorMsg(err?.message || "获取城市对比失败");
      } finally {
        setBusy(false);
      }
    }, []);

    const loadAlerts = React.useCallback(async () => {
      try {
        const res = await invokeOperation(OP_ALERTS, {});
        if (res?.outcome === "confirmed") {
          setAlerts(res.data?.records ?? []);
        }
      } catch (err) {
        setErrorMsg(err?.message || "读取预警规则失败");
      }
    }, []);

    React.useEffect(() => {
      if (initialTab !== "alerts" || !props.hideOverview) {
        void loadCurrent(queryCity);
      }
      void loadAlerts();
    }, []);

    React.useEffect(() => {
      if (tab === "forecast" && forecastRows.length === 0) {
        void loadForecast(forecastCity);
      } else if (tab === "compare" && chartRows.length === 0) {
        void loadCompare(metric);
      } else if (tab === "alerts") {
        void loadAlerts();
      }
    }, [tab]);

    const handlePreview = async () => {
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_PREVIEW_ALERT, {
          city: alertCity,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
        });
        if (res?.outcome === "confirmed") {
          setPreview(res.data);
        } else {
          setErrorMsg(res?.errorMessage || "预览失败");
        }
      } catch (err) {
        setErrorMsg(err?.message || "预览失败");
      } finally {
        setBusy(false);
      }
    };

    const handleApply = async () => {
      if (!preview?.previewToken) return;
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_SET_ALERT, {
          city: alertCity,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
          previewToken: preview.previewToken,
        });
        if (res?.outcome === "confirmed") {
          setStatusMsg(`已保存 ${alertCity} 预警规则`);
          setPreview(null);
          await loadAlerts();
        } else {
          setErrorMsg(res?.errorMessage || "保存失败");
        }
      } catch (err) {
        setErrorMsg(err?.message || "保存失败");
      } finally {
        setBusy(false);
      }
    };

    const handleDeleteAlert = async (city) => {
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_DELETE_ALERT, { city });
        if (res?.outcome === "confirmed") {
          setStatusMsg(`已删除 ${city} 预警规则`);
          await loadAlerts();
        } else {
          setErrorMsg(res?.errorMessage || "删除失败");
        }
      } catch (err) {
        setErrorMsg(err?.message || "删除失败");
      } finally {
        setBusy(false);
      }
    };

    const chartValues = chartRows.map((r) => Number(r.value) || 0);
    const hasNegChart = chartValues.some((v) => v < 0);
    const chartMin = hasNegChart ? Math.min(0, ...chartValues) : 0;
    const chartMax = Math.max(0, ...chartValues);
    const chartSpan = Math.max(1, chartMax - chartMin);
    const chartZeroPct = ((0 - chartMin) / chartSpan) * 100;

    const forecastTableRows =
      forecastCity.trim() === "" && forecastRows.length > 0
        ? forecastRows.slice(0, 15)
        : forecastRows.slice(0, 12);
    const fLows = forecastTableRows
      .map((r) => r.lowC)
      .filter((n) => typeof n === "number" && Number.isFinite(n));
    const fHighs = forecastTableRows
      .map((r) => r.highC)
      .filter((n) => typeof n === "number" && Number.isFinite(n));
    const fMin = fLows.length > 0 ? Math.min(...fLows) : 0;
    const fMax = fHighs.length > 0 ? Math.max(...fHighs) : fMin + 1;

    const metricUnitMap = {
      tempC: "℃",
      apparentTempC: "℃",
      rainPct: "%",
      humidity: "%",
      windKmh: "km/h",
    };

    const inner = h(
      "div",
      null,
      h(
        "div",
        { className: "mb-3 flex flex-wrap items-center justify-between gap-2" },
        searchOpen
          ? h(
              "form",
              {
                className: "flex min-w-0 flex-1 items-center gap-1.5",
                onSubmit: (e) => {
                  e.preventDefault();
                  void loadCurrent(queryCity);
                },
              },
              h("input", {
                type: "text",
                value: queryCity,
                placeholder: "输入城市名（上海 / Tokyo / London）",
                onChange: (e) => setQueryCity(e.target.value),
                className:
                  "min-w-0 flex-1 rounded-full px-3 py-1 text-[12px] outline-none placeholder:text-white/60",
                style: GLASS_INPUT_STYLE,
              }),
              h(
                "button",
                {
                  type: "submit",
                  disabled: busy,
                  className:
                    "rounded-full px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer disabled:opacity-50",
                  style: { background: "rgba(255,255,255,0.24)" },
                },
                busy ? "..." : "查询",
              ),
              h(
                "button",
                {
                  type: "button",
                  onClick: () => setSearchOpen(false),
                  className:
                    "rounded-full px-2 py-1 text-[11px] text-white/75 hover:text-white cursor-pointer",
                },
                "取消",
              ),
            )
          : h(
              "button",
              {
                type: "button",
                onClick: () => setSearchOpen(true),
                className:
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium text-white/90 hover:text-white cursor-pointer",
                style: GLASS_MODULE_STYLE,
                title: "切换城市",
              },
              h(
                "svg",
                {
                  width: 12,
                  height: 12,
                  viewBox: "0 0 24 24",
                  fill: "none",
                  stroke: "currentColor",
                  strokeWidth: 2,
                },
                h("circle", { cx: "11", cy: "11", r: "7" }),
                h("path", { d: "M20 20l-3.5-3.5", strokeLinecap: "round" }),
              ),
              h("span", null, widget?.label || queryCity || "切换城市"),
            ),
        h(
          "div",
          {
            className: "flex items-center gap-0.5 rounded-full p-0.5",
            style: { background: "rgba(0,0,0,0.16)" },
          },
          ...[
            { id: "current", label: "概览" },
            { id: "forecast", label: "预报" },
            { id: "compare", label: "对比" },
            { id: "alerts", label: `预警 ${alerts.length}` },
          ].map((item) =>
            h(
              "button",
              {
                key: item.id,
                type: "button",
                onClick: () => {
                  setTab(item.id);
                  setErrorMsg("");
                },
                className: "rounded-full px-2.5 py-1 text-[11px] transition-colors cursor-pointer",
                style:
                  tab === item.id
                    ? { background: "rgba(255,255,255,0.24)", color: "#FFFFFF", fontWeight: 500 }
                    : { color: "rgba(255,255,255,0.74)" },
              },
              item.label,
            ),
          ),
        ),
      ),

      errorMsg
        ? h(
            "div",
            {
              className: "mb-3 rounded-xl px-3 py-2 text-[11.5px]",
              style: {
                background: "rgba(239,68,68,0.24)",
                border: "1px solid rgba(254,202,202,0.35)",
              },
            },
            errorMsg,
          )
        : null,

      tab === "current"
        ? widget
          ? h(
              "div",
              { className: "space-y-3" },
              renderHeroSection(h, widget, isCompact),
              renderHourlyStrip(h, widget, isCompact ? 12 : 24),
              renderDailyList(h, widget, isCompact ? 5 : 7),
              renderMetricsGrid(h, widget, isCompact),
              h(
                "div",
                {
                  className: "flex items-center justify-between px-1 text-[10px]",
                  style: { color: "rgba(255,255,255,0.62)" },
                },
                h("span", null, `数据来源：${widget.source || "Open-Meteo (live)"}`),
                h(
                  "span",
                  null,
                  widget.observedAt ? `观测 ${widget.observedAt.replace("T", " ")}` : "",
                ),
              ),
            )
          : h(
              "div",
              { className: "py-10 text-center text-[12px] text-white/80" },
              busy ? "正在加载实时天气..." : "点击左上角城市名搜索全球天气",
            )
        : null,

      tab === "forecast"
        ? h(
            "div",
            { className: "space-y-3" },
            h(
              "form",
              {
                className: "flex items-center gap-2",
                onSubmit: (e) => {
                  e.preventDefault();
                  void loadForecast(forecastCity);
                },
              },
              h("input", {
                type: "text",
                value: forecastCity,
                placeholder: "留空看默认 5 城 5 日，或输入城市查 7 日",
                onChange: (e) => setForecastCity(e.target.value),
                className:
                  "min-w-0 flex-1 rounded-full px-3 py-1.5 text-[12px] outline-none placeholder:text-white/60",
                style: GLASS_INPUT_STYLE,
              }),
              h(
                "button",
                {
                  type: "submit",
                  disabled: busy,
                  className:
                    "rounded-full px-3 py-1.5 text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-50",
                  style: { background: "rgba(255,255,255,0.22)" },
                },
                busy ? "..." : "刷新",
              ),
            ),
            h(
              "div",
              {
                className: "divide-y divide-white/12 rounded-2xl px-3.5 py-2",
                style: GLASS_MODULE_STYLE,
              },
              ...(forecastTableRows.length === 0
                ? [
                    h(
                      "div",
                      { key: "empty", className: "py-6 text-center text-[12px] text-white/75" },
                      busy ? "正在拉取预报..." : "暂无预报数据",
                    ),
                  ]
                : forecastTableRows.map((row) =>
                    h(
                      "div",
                      {
                        key: `${row.cityRef}:${row.date}`,
                        className: "flex items-center gap-2.5 py-2 text-[11.5px]",
                      },
                      h("span", { className: "w-12 shrink-0 truncate font-medium" }, row.city),
                      h(
                        "span",
                        { className: "w-12 shrink-0 font-mono text-[10.5px] text-white/70" },
                        String(row.date).slice(5),
                      ),
                      h(
                        "div",
                        { className: "flex w-14 shrink-0 items-center gap-1" },
                        renderWeatherIcon(h, inferCodeFromLabel(row.condition), true, 16),
                        h(
                          "span",
                          { className: "truncate text-[10.5px] text-white/80" },
                          row.condition,
                        ),
                      ),
                      h(
                        "span",
                        { className: "w-8 shrink-0 text-right tabular-nums text-white/72" },
                        formatTemp(row.lowC),
                      ),
                      renderRangeBar(h, row.lowC, row.highC, fMin, fMax),
                      h(
                        "span",
                        { className: "w-8 shrink-0 text-right font-medium tabular-nums" },
                        formatTemp(row.highC),
                      ),
                    ),
                  )),
            ),
          )
        : null,

      tab === "compare"
        ? h(
            "div",
            { className: "space-y-3" },
            h(
              "div",
              { className: "flex flex-wrap gap-1.5" },
              ...[
                { id: "tempC", label: "温度 ℃" },
                { id: "apparentTempC", label: "体感 ℃" },
                { id: "rainPct", label: "降水 %" },
                { id: "humidity", label: "湿度 %" },
                { id: "windKmh", label: "风速" },
              ].map((m) =>
                h(
                  "button",
                  {
                    key: m.id,
                    type: "button",
                    onClick: () => {
                      setMetric(m.id);
                      void loadCompare(m.id);
                    },
                    className: "rounded-full px-2.5 py-1 text-[11px] cursor-pointer",
                    style:
                      metric === m.id
                        ? {
                            background: "rgba(255,255,255,0.28)",
                            color: "#FFFFFF",
                            fontWeight: 500,
                          }
                        : { background: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.78)" },
                  },
                  m.label,
                ),
              ),
            ),
            h(
              "div",
              { className: "space-y-2.5 rounded-2xl p-3.5", style: GLASS_MODULE_STYLE },
              ...(chartRows.length === 0
                ? [
                    h(
                      "div",
                      { key: "empty", className: "py-6 text-center text-[12px] text-white/75" },
                      busy ? "正在对比多城市数据..." : "暂无对比数据",
                    ),
                  ]
                : chartRows.map((row) => {
                    const num = Number(row.value) || 0;
                    const barLeft = num < 0 ? ((num - chartMin) / chartSpan) * 100 : chartZeroPct;
                    const barWidth = Math.max(2, (Math.abs(num) / chartSpan) * 100);
                    return h(
                      "div",
                      { key: row.city, className: "space-y-1" },
                      h(
                        "div",
                        { className: "flex items-center justify-between text-[12px]" },
                        h(
                          "span",
                          { className: "flex items-center gap-1.5 font-medium" },
                          renderWeatherIcon(h, inferCodeFromLabel(row.condition), true, 16),
                          `${row.city} · ${row.condition}`,
                        ),
                        h(
                          "span",
                          { className: "font-mono text-[11px] tabular-nums text-white/85" },
                          `${num} ${metricUnitMap[metric] ?? ""}`.trim(),
                        ),
                      ),
                      h(
                        "div",
                        {
                          className: "relative h-2 overflow-hidden rounded-full",
                          style: { background: "rgba(0,0,0,0.18)" },
                        },
                        hasNegChart
                          ? h("div", {
                              className: "absolute inset-y-0 w-px",
                              style: {
                                left: `${chartZeroPct}%`,
                                background: "rgba(255,255,255,0.45)",
                              },
                            })
                          : null,
                        h("div", {
                          className: "absolute inset-y-0 rounded-full transition-all",
                          style: {
                            left: `${barLeft}%`,
                            width: `${barWidth}%`,
                            background:
                              num < 0
                                ? "linear-gradient(90deg, #93c5fd, #60a5fa)"
                                : "linear-gradient(90deg, #fde68a, #fb923c)",
                          },
                        }),
                      ),
                    );
                  })),
            ),
          )
        : null,

      tab === "alerts"
        ? h(
            "div",
            { className: "space-y-3" },
            alerts.length > 0
              ? h(
                  "div",
                  { className: "divide-y divide-white/12 rounded-2xl", style: GLASS_MODULE_STYLE },
                  ...alerts.map((rule) =>
                    h(
                      "div",
                      {
                        key: rule.city,
                        className: "flex items-center justify-between gap-2 px-3.5 py-2.5",
                      },
                      h(
                        "div",
                        { className: "min-w-0 space-y-0.5" },
                        h(
                          "div",
                          { className: "flex items-center gap-2 text-[12px]" },
                          h("span", { className: "font-medium" }, rule.label || rule.city),
                          h(
                            "span",
                            {
                              className: "rounded-full px-1.5 py-0.5 text-[10px]",
                              style: rule.triggered
                                ? { background: "rgba(248,113,113,0.3)", color: "#fee2e2" }
                                : { background: "rgba(52,211,153,0.28)", color: "#d1fae5" },
                            },
                            rule.status,
                          ),
                        ),
                        h(
                          "div",
                          { className: "text-[10.5px] text-white/75" },
                          `${rule.minTempC}–${rule.maxTempC}℃ · 降水≥${rule.rainThresholdPct}% · ${rule.summary}`,
                        ),
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          disabled: busy,
                          onClick: () => void handleDeleteAlert(rule.city),
                          className:
                            "rounded-full px-2.5 py-1 text-[10.5px] text-white/75 hover:bg-white/15 hover:text-white cursor-pointer",
                        },
                        "删除",
                      ),
                    ),
                  ),
                )
              : h(
                  "div",
                  {
                    className: "rounded-2xl px-3.5 py-3 text-[12px] text-white/75",
                    style: GLASS_MODULE_STYLE,
                  },
                  "暂无已保存预警规则，可在下方创建。",
                ),
            h(
              "div",
              { className: "rounded-2xl p-3 space-y-2.5", style: GLASS_MODULE_STYLE },
              h(
                "div",
                { className: "grid grid-cols-2 gap-2" },
                h(
                  "label",
                  { className: "space-y-1" },
                  h("span", { className: "text-[10.5px] text-white/75" }, "城市"),
                  h("input", {
                    type: "text",
                    value: alertCity,
                    onChange: (e) => {
                      setAlertCity(e.target.value);
                      setPreview(null);
                    },
                    className: "w-full rounded-xl px-2.5 py-1 text-[12px] outline-none",
                    style: GLASS_INPUT_STYLE,
                  }),
                ),
                h(
                  "label",
                  { className: "space-y-1" },
                  h("span", { className: "text-[10.5px] text-white/75" }, "降水阈值 %"),
                  h("input", {
                    type: "number",
                    value: rainThresholdPct,
                    onChange: (e) => {
                      setRainThresholdPct(e.target.value);
                      setPreview(null);
                    },
                    className: "w-full rounded-xl px-2.5 py-1 text-[12px] outline-none",
                    style: GLASS_INPUT_STYLE,
                  }),
                ),
                h(
                  "label",
                  { className: "space-y-1" },
                  h("span", { className: "text-[10.5px] text-white/75" }, "低温 ℃"),
                  h("input", {
                    type: "number",
                    value: minTempC,
                    onChange: (e) => {
                      setMinTempC(e.target.value);
                      setPreview(null);
                    },
                    className: "w-full rounded-xl px-2.5 py-1 text-[12px] outline-none",
                    style: GLASS_INPUT_STYLE,
                  }),
                ),
                h(
                  "label",
                  { className: "space-y-1" },
                  h("span", { className: "text-[10.5px] text-white/75" }, "高温 ℃"),
                  h("input", {
                    type: "number",
                    value: maxTempC,
                    onChange: (e) => {
                      setMaxTempC(e.target.value);
                      setPreview(null);
                    },
                    className: "w-full rounded-xl px-2.5 py-1 text-[12px] outline-none",
                    style: GLASS_INPUT_STYLE,
                  }),
                ),
              ),
              h(
                "div",
                { className: "flex items-center gap-2" },
                h(
                  "button",
                  {
                    type: "button",
                    disabled: busy,
                    onClick: () => void handlePreview(),
                    className:
                      "rounded-full px-3 py-1.5 text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-50",
                    style: { background: "rgba(255,255,255,0.2)" },
                  },
                  "预览 Diff",
                ),
                preview
                  ? h(
                      "button",
                      {
                        type: "button",
                        disabled: busy,
                        onClick: () => void handleApply(),
                        className:
                          "rounded-full bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-900 cursor-pointer disabled:opacity-50",
                      },
                      "确认保存",
                    )
                  : null,
              ),
              preview
                ? h(
                    "div",
                    {
                      className: "space-y-1 rounded-xl p-2.5 font-mono text-[11px]",
                      style: {
                        background: "rgba(251,191,36,0.18)",
                        border: "1px solid rgba(253,230,138,0.35)",
                      },
                    },
                    ...(preview.records ?? []).map((entry) =>
                      h(
                        "div",
                        { key: entry.field },
                        `${entry.field}: ${entry.before ?? "∅"} → ${entry.after}`,
                      ),
                    ),
                  )
                : null,
              statusMsg
                ? h(
                    "div",
                    {
                      className: "rounded-xl px-2.5 py-1.5 text-[11px]",
                      style: { background: "rgba(255,255,255,0.16)" },
                    },
                    statusMsg,
                  )
                : null,
            ),
          )
        : null,
    );

    return renderSkyShell(h, widget, inner, "my-2 shadow-lg");
  };
}

function getSpecDescription(name) {
  return WEATHER_OPENUI_COMPONENTS.find((c) => c.name === name)?.description ?? name;
}

export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const h = host.React.createElement;
    const loadWidgetShared = createSharedWidgetLoader(host.invokeOperation);
    const Workbench = createWeatherWorkbench(host.React, host.invokeOperation, loadWidgetShared);

    builder.settingsCard?.(() => h(Workbench, { compact: false }));

    // Fallback pinned card when the Agent calls `studio_weather_current` without composing OpenUI parts.
    builder.toolCardRenderer?.(OP_CURRENT, ({ tool }) => {
      const city = extractCityFromTool(tool);
      return h(Workbench, {
        key: city || "default",
        city,
        initialTab: "current",
        compact: true,
      });
    });

    // Manual ```weather-card JSON block renderer.
    builder.blockRenderer(WEATHER_BLOCK_LANG, (props) => {
      let spec = {};
      if (props.closed && props.code?.trim()) {
        try {
          spec = JSON.parse(props.code);
        } catch {
          spec = {};
        }
      }
      return h(Workbench, {
        city: typeof spec.city === "string" ? spec.city : undefined,
        initialTab: typeof spec.tab === "string" ? spec.tab : undefined,
        compact: typeof spec.compact === "boolean" ? spec.compact : true,
      });
    });

    // Composable OpenUI Lang widgets (schema shared with server prompt via `WEATHER_OPENUI_COMPONENTS`).
    if (host.openui?.defineComponent && host.openui?.z && builder.openuiComponent) {
      const { defineComponent, z } = host.openui;
      const HeroPart = createStandalonePart(host.React, loadWidgetShared, (ce, widget, opts) =>
        renderHeroSection(ce, widget, Boolean(opts.compact)),
      );
      const HourlyPart = createStandalonePart(host.React, loadWidgetShared, (ce, widget, opts) =>
        renderHourlyStrip(ce, widget, opts.hours ?? 12),
      );
      const DailyPart = createStandalonePart(host.React, loadWidgetShared, (ce, widget, opts) =>
        renderDailyList(ce, widget, opts.days ?? 7),
      );
      const MetricsPart = createStandalonePart(host.React, loadWidgetShared, (ce, widget, opts) =>
        renderMetricsGrid(ce, widget, opts.compact !== false),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherHero",
          description: getSpecDescription("WeatherHero"),
          props: z.object({
            city: z.string(),
            compact: z.boolean().optional(),
          }),
          component: ({ props }) =>
            h(HeroPart, { city: props.city, options: { compact: props.compact } }),
        }),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherHourly",
          description: getSpecDescription("WeatherHourly"),
          props: z.object({
            city: z.string(),
            hours: z.number().optional(),
          }),
          component: ({ props }) =>
            h(HourlyPart, { city: props.city, options: { hours: props.hours } }),
        }),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherDaily",
          description: getSpecDescription("WeatherDaily"),
          props: z.object({
            city: z.string(),
            days: z.number().optional(),
          }),
          component: ({ props }) =>
            h(DailyPart, { city: props.city, options: { days: props.days } }),
        }),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherMetrics",
          description: getSpecDescription("WeatherMetrics"),
          props: z.object({
            city: z.string(),
            compact: z.boolean().optional(),
          }),
          component: ({ props }) =>
            h(MetricsPart, { city: props.city, options: { compact: props.compact } }),
        }),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherAlerts",
          description: getSpecDescription("WeatherAlerts"),
          props: z.object({
            city: z.string().optional(),
          }),
          component: ({ props }) =>
            h(Workbench, {
              city: props.city,
              initialTab: "alerts",
              compact: true,
              hideOverview: true,
            }),
        }),
      );
    }
  },
};

export default webFacet;
