import { OP_CURRENT } from "../contract.js";
import { renderSolarArc, renderWeatherIcon } from "./icons.js";
import {
  computeTempRangeBar,
  formatCompassLabel,
  formatTemp,
  formatUvLabel,
  GLASS_MODULE_STYLE,
  getWeatherTheme,
  inferCodeFromLabel,
  parseWidgetFromResult,
} from "./theme.js";

const SHARED_CACHE_TTL_MS = 60_000;

/**
 * Shared in-flight + short-TTL cache so multiple composable weather OpenUI parts
 * rendered inside the same `Card` share a single `OP_CURRENT` request per city.
 */
export function createSharedWidgetLoader(
  invokeOperation,
  { ttlMs = SHARED_CACHE_TTL_MS, now = () => Date.now() } = {},
) {
  const entries = new Map();
  const inFlight = new Map();

  return async (cityName) => {
    const key = String(cityName ?? "")
      .trim()
      .toLowerCase();
    const cached = entries.get(key);
    if (cached && cached.expiresAt > now()) {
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
            entries.set(key, { widget, expiresAt: now() + ttlMs });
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

export function renderRangeBar(h, lowC, highC, minBound, maxBound, curTemp = null) {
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

export function renderMetricTile(h, key, title, mainVal, subText, visual = null) {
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
        className: "text-caption font-medium tracking-wider uppercase",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      title,
    ),
    h("div", { className: "font-sans text-title font-medium tabular-nums text-white" }, mainVal),
    visual,
    subText
      ? h(
          "div",
          { className: "text-caption leading-snug", style: { color: "rgba(255,255,255,0.78)" } },
          subText,
        )
      : null,
  );
}

export function renderHeroSection(h, widget, isCompact = false) {
  return h(
    "div",
    { className: "flex flex-wrap items-center justify-between gap-2 px-1 pt-1 pb-1" },
    h(
      "div",
      { className: "min-w-0 space-y-0.5" },
      h(
        "div",
        { className: "flex items-center gap-1.5" },
        h("span", { className: "truncate text-title font-semibold" }, widget.label),
        widget.country
          ? h(
              "span",
              { className: "text-caption", style: { color: "rgba(255,255,255,0.68)" } },
              widget.country,
            )
          : null,
      ),
      h(
        "div",
        {
          className: `${isCompact ? "text-[44px]" : "text-[52px]"} leading-none font-light tracking-display tabular-nums`,
        },
        Number.isFinite(widget.tempC) ? `${widget.tempC}°` : formatTemp(widget.tempC),
      ),
    ),
    h(
      "div",
      { className: "flex shrink-0 flex-col items-end gap-1 text-right" },
      renderWeatherIcon(h, widget.weatherCode, widget.isDay !== false, isCompact ? 40 : 48),
      h("div", { className: "text-body font-medium" }, widget.condition),
      h(
        "div",
        { className: "text-footnote tabular-nums", style: { color: "rgba(255,255,255,0.86)" } },
        `最高 ${formatTemp(widget.highC)}  最低 ${formatTemp(widget.lowC)}`,
      ),
      widget.apparentTempC !== null && widget.apparentTempC !== undefined
        ? h(
            "div",
            { className: "text-caption tabular-nums", style: { color: "rgba(255,255,255,0.72)" } },
            `体感 ${formatTemp(widget.apparentTempC)}`,
          )
        : null,
    ),
  );
}

export function renderHourlyStrip(h, widget, maxHours = 12) {
  const hourlyRows = Array.isArray(widget?.hourly) ? widget.hourly : [];
  if (hourlyRows.length === 0) return null;
  const count = Math.max(1, Math.min(hourlyRows.length, 48, Math.round(maxHours)));
  return h(
    "div",
    { className: "rounded-2xl px-3 py-2.5", style: GLASS_MODULE_STYLE },
    h(
      "div",
      {
        className:
          "mb-2 flex items-center justify-between text-caption font-medium uppercase tracking-wider",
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
              className: `text-caption tabular-nums ${item.isNow ? "font-semibold" : "font-normal"}`,
              style: {
                color: item.isNow ? "#FFFFFF" : "rgba(255,255,255,0.82)",
              },
            },
            item.hour,
          ),
          renderWeatherIcon(h, item.weatherCode, item.isDay !== false, 20),
          h(
            "span",
            {
              className: "min-h-[12px] text-caption font-medium tabular-nums",
              style: {
                color:
                  typeof item.rainPct === "number" && item.rainPct >= 20
                    ? "#bae6fd"
                    : "transparent",
              },
            },
            typeof item.rainPct === "number" && item.rainPct >= 20 ? `${item.rainPct}%` : "0%",
          ),
          h(
            "span",
            { className: "text-subheadline font-medium tabular-nums" },
            formatTemp(item.tempC),
          ),
        ),
      ),
    ),
  );
}

export function renderForecastCards(h, rows) {
  const byCity = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.city !== "string" || typeof row.date !== "string") continue;
    const days = byCity.get(row.city) ?? [];
    days.push({
      ...row,
      weekday: row.date.slice(5),
      weatherCode: inferCodeFromLabel(row.condition),
    });
    byCity.set(row.city, days);
  }
  if (!byCity.size)
    return h("span", { className: "text-footnote text-muted-foreground" }, "暂无天气预报");
  return h(
    "div",
    { className: "space-y-2" },
    ...Array.from(byCity, ([city, daily]) =>
      h("div", { key: city }, renderSkyShell(h, daily[0], renderDailyList(h, { daily }, 7, city))),
    ),
  );
}

export function renderDailyList(h, widget, maxDays = 7, city) {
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
        className: "mb-1.5 text-caption font-medium uppercase tracking-wider",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      `${city ? `${city} · ` : ""}${visible.length} 日预报`,
    ),
    h(
      "div",
      { className: "divide-y divide-white/12" },
      ...visible.map((day, idx) =>
        h(
          "div",
          {
            key: day.date,
            className: "flex items-center gap-3 py-1.5 text-footnote",
          },
          h(
            "span",
            { className: "w-[5ch] shrink-0 whitespace-nowrap font-medium tabular-nums" },
            day.weekday,
          ),
          h(
            "div",
            { className: "flex w-[4.5em] shrink-0 items-center gap-1" },
            renderWeatherIcon(h, day.weatherCode, true, 18),
            typeof day.rainPct === "number" && day.rainPct >= 20
              ? h(
                  "span",
                  {
                    className: "text-caption font-medium tabular-nums",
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

function renderFeelsTile(h, widget) {
  return renderMetricTile(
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
  );
}

function renderHumidityTile(h, widget) {
  return renderMetricTile(
    h,
    "humidity",
    "湿度",
    widget.humidity !== null && widget.humidity !== undefined
      ? `${Math.round(widget.humidity)}%`
      : "—",
    `今日降水概率 ${widget.rainPct ?? "—"}%`,
  );
}

function renderWindTile(h, widget) {
  return renderMetricTile(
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
          { className: "flex items-center gap-1 text-caption text-white/75" },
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
  );
}

function renderSunTile(h, widget) {
  return renderMetricTile(
    h,
    "sun",
    "日出与日落",
    widget.sunrise || "—",
    widget.sunset ? `日落 ${widget.sunset}` : "",
    renderSolarArc(h, widget.sunrise, widget.sunset, widget.observedAt),
  );
}

function renderUvTile(h, widget) {
  return renderMetricTile(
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
  );
}

function renderPressureTile(h, widget) {
  return renderMetricTile(
    h,
    "pressure",
    "气压与降水",
    widget.pressureHpa !== null && widget.pressureHpa !== undefined
      ? `${Math.round(widget.pressureHpa)} hPa`
      : "—",
    `当前降水量 ${widget.precipitationMm ?? 0} mm`,
  );
}

export function renderWindCard(h, widget) {
  const dirLabel = formatCompassLabel(widget.windDirectionDeg) || "10m 实时风速";
  return h(
    "div",
    {
      className: "flex items-center justify-between gap-4 rounded-2xl px-3.5 py-3",
      style: GLASS_MODULE_STYLE,
    },
    h(
      "div",
      { className: "space-y-0.5" },
      h(
        "div",
        {
          className: "text-caption font-medium tracking-wider uppercase",
          style: { color: "rgba(255,255,255,0.68)" },
        },
        `${widget.label} · 风速`,
      ),
      h(
        "div",
        { className: "text-[26px] font-medium leading-tight tabular-nums text-white" },
        widget.windKmh !== null && widget.windKmh !== undefined
          ? `${Math.round(widget.windKmh)} km/h`
          : "—",
      ),
      h(
        "div",
        { className: "text-footnote", style: { color: "rgba(255,255,255,0.78)" } },
        dirLabel,
      ),
    ),
    typeof widget.windDirectionDeg === "number"
      ? h(
          "div",
          {
            className: "flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-full",
            style: { background: "rgba(255,255,255,0.14)" },
          },
          h(
            "span",
            {
              className: "text-title leading-none text-white",
              style: {
                display: "inline-block",
                transform: `rotate(${widget.windDirectionDeg}deg)`,
              },
            },
            "↑",
          ),
          h(
            "span",
            { className: "mt-0.5 text-caption tabular-nums text-white/75" },
            `${Math.round(widget.windDirectionDeg)}°`,
          ),
        )
      : null,
  );
}

export function renderUvCard(h, widget) {
  return h(
    "div",
    { className: "space-y-2.5 rounded-2xl px-3.5 py-3", style: GLASS_MODULE_STYLE },
    h(
      "div",
      { className: "flex items-baseline justify-between gap-3" },
      h(
        "div",
        { className: "space-y-0.5" },
        h(
          "div",
          {
            className: "text-caption font-medium tracking-wider uppercase",
            style: { color: "rgba(255,255,255,0.68)" },
          },
          `${widget.label} · 紫外线指数`,
        ),
        h(
          "div",
          { className: "text-[26px] font-medium leading-tight tabular-nums text-white" },
          widget.uvMax !== null && widget.uvMax !== undefined
            ? String(Math.round(widget.uvMax))
            : "—",
        ),
      ),
      h(
        "div",
        { className: "text-footnote font-medium", style: { color: "rgba(255,255,255,0.88)" } },
        formatUvLabel(widget.uvMax),
      ),
    ),
    typeof widget.uvMax === "number"
      ? h(
          "div",
          {
            className: "relative h-2 w-full rounded-full",
            style: {
              background:
                "linear-gradient(90deg, #4ade80 0%, #facc15 35%, #fb923c 65%, #ef4444 100%)",
            },
          },
          h("div", {
            className:
              "absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white",
            style: {
              left: `${Math.max(4, Math.min(96, (widget.uvMax / 11) * 100))}%`,
              boxShadow: "0 0 0 1.5px rgba(0,0,0,0.22)",
            },
          }),
        )
      : null,
  );
}

export function renderSunCard(h, widget) {
  return h(
    "div",
    {
      className: "flex items-center justify-between gap-4 rounded-2xl px-3.5 py-3",
      style: GLASS_MODULE_STYLE,
    },
    h(
      "div",
      { className: "space-y-0.5" },
      h(
        "div",
        {
          className: "text-caption font-medium tracking-wider uppercase",
          style: { color: "rgba(255,255,255,0.68)" },
        },
        `${widget.label} · 日出与日落`,
      ),
      h(
        "div",
        { className: "text-[24px] font-medium leading-tight tabular-nums text-white" },
        widget.sunrise || "—",
      ),
      h(
        "div",
        { className: "text-footnote tabular-nums", style: { color: "rgba(255,255,255,0.78)" } },
        widget.sunset ? `日落 ${widget.sunset}` : "—",
      ),
    ),
    h(
      "div",
      { className: "w-32 shrink-0" },
      renderSolarArc(h, widget.sunrise, widget.sunset, widget.observedAt),
    ),
  );
}

export function renderAtmosphereCard(h, widget) {
  return h(
    "div",
    { className: "space-y-2" },
    h(
      "div",
      {
        className: "px-1 text-caption font-medium tracking-wider uppercase",
        style: { color: "rgba(255,255,255,0.68)" },
      },
      `${widget.label} · 湿度与气压`,
    ),
    h(
      "div",
      { className: "grid grid-cols-2 gap-2" },
      renderHumidityTile(h, widget),
      renderPressureTile(h, widget),
    ),
  );
}

export function renderMetricsGrid(h, widget, isCompact = false) {
  return h(
    "div",
    { className: isCompact ? "grid grid-cols-2 gap-2" : "grid grid-cols-2 gap-2 sm:grid-cols-3" },
    renderFeelsTile(h, widget),
    renderHumidityTile(h, widget),
    renderWindTile(h, widget),
    renderSunTile(h, widget),
    renderUvTile(h, widget),
    renderPressureTile(h, widget),
  );
}

export function renderSkyShell(h, widget, body, extraClass = "") {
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

const NOOP_USE_STREAMING = () => false;

export function createStandalonePart(
  React,
  loadWidgetShared,
  renderContent,
  useIsStreamingHook = NOOP_USE_STREAMING,
) {
  const h = React.createElement;
  const useStreaming =
    typeof useIsStreamingHook === "function" ? useIsStreamingHook : NOOP_USE_STREAMING;
  return function WeatherPart({ city, options = {} }) {
    const isStreaming = Boolean(useStreaming());
    const [widget, setWidget] = React.useState(null);
    const [errorMsg, setErrorMsg] = React.useState("");
    const [loading, setLoading] = React.useState(true);
    const [retryTick, setRetryTick] = React.useState(0);

    React.useEffect(() => {
      const targetCity = String(city ?? "").trim();
      if (isStreaming || !targetCity) {
        setLoading(true);
        setErrorMsg("");
        return undefined;
      }
      let cancelled = false;
      setLoading(true);
      setErrorMsg("");
      loadWidgetShared(targetCity).then((res) => {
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
    }, [city, isStreaming, retryTick]);

    if (errorMsg) {
      return renderSkyShell(
        h,
        null,
        h(
          "div",
          { className: "flex items-center justify-between gap-2 text-footnote text-white/90" },
          h("span", { className: "min-w-0 truncate" }, errorMsg),
          h(
            "button",
            {
              type: "button",
              onClick: () => setRetryTick((n) => n + 1),
              className:
                "shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium text-white cursor-pointer",
              style: { background: "rgba(255,255,255,0.2)" },
            },
            "重试",
          ),
        ),
      );
    }
    if (!widget) {
      return renderSkyShell(
        h,
        null,
        h(
          "div",
          {
            className: "flex items-center justify-between py-2.5 px-1 text-footnote text-white/80",
          },
          h(
            "span",
            null,
            isStreaming
              ? `正在生成 ${city || ""} 天气部件...`
              : loading
                ? `正在加载 ${city} 天气...`
                : "暂无数据",
          ),
          h("span", {
            className: "h-2.5 w-16 animate-pulse rounded-full",
            style: { background: "rgba(255,255,255,0.22)" },
          }),
        ),
      );
    }
    const content = renderContent(h, widget, options);
    return content ? renderSkyShell(h, widget, content) : null;
  };
}
