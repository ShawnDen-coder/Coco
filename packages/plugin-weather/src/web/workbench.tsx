import type { Comparison, ForecastRow, Metric, WeatherWidget } from "../contract.js";
import { OP_COMPARE, OP_FORECAST } from "../contract.js";
import { createWeatherAlerts } from "./alerts.js";
import { renderWeatherIcon } from "./icons.js";
import { formatTemp, GLASS_INPUT_STYLE, GLASS_MODULE_STYLE, inferCodeFromLabel } from "./theme.js";
import type { Host, LoadWidget, ReactApi } from "./types.js";
import {
  renderDailyList,
  renderHeroSection,
  renderHourlyStrip,
  renderMetricsGrid,
  renderRangeBar,
  renderSkyShell,
} from "./widgets.js";

const METRIC_UNIT_MAP = {
  tempC: "℃",
  apparentTempC: "℃",
  rainPct: "%",
  humidity: "%",
  windKmh: "km/h",
};

export function createWeatherWorkbench(
  React: ReactApi,
  invokeOperation: Host["invokeOperation"],
  loadWidgetShared: LoadWidget,
) {
  const h = React.createElement;
  const Alerts = createWeatherAlerts(React, invokeOperation);

  return function WeatherWorkbench(
    props: { initialTab?: string; city?: string; compact?: boolean } = {},
  ) {
    const initialTab = props.initialTab || "current";
    const isCompact = props.compact === true;
    const [tab, setTab] = React.useState(initialTab);
    const [queryCity, setQueryCity] = React.useState(props.city || "上海");
    const [searchOpen, setSearchOpen] = React.useState(false);
    const [widget, setWidget] = React.useState<WeatherWidget | null>(null);
    const [forecastRows, setForecastRows] = React.useState<ForecastRow[]>([]);
    const [forecastCity, setForecastCity] = React.useState(props.city || "");
    const [metric, setMetric] = React.useState<Metric>("tempC");
    const [chartRows, setChartRows] = React.useState<Comparison[]>([]);
    const [alertCount, setAlertCount] = React.useState<number>();
    const [errorMsg, setErrorMsg] = React.useState("");
    const [busy, setBusy] = React.useState(false);

    const loadCurrent = React.useCallback(async (cityName: string) => {
      setBusy(true);
      setErrorMsg("");
      try {
        const res = await loadWidgetShared(cityName);
        if (res && "ok" in res) {
          setErrorMsg(res.error || "获取实时天气失败");
        } else if (res) {
          setWidget(res);
          setSearchOpen(false);
        }
      } finally {
        setBusy(false);
      }
    }, []);

    const loadForecast = React.useCallback(async (cityName: string) => {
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
        setErrorMsg((err instanceof Error && err.message) || "获取天气预报失败");
      } finally {
        setBusy(false);
      }
    }, []);

    const loadCompare = React.useCallback(async (targetMetric: Metric) => {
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
        setErrorMsg((err instanceof Error && err.message) || "获取城市对比失败");
      } finally {
        setBusy(false);
      }
    }, []);

    React.useEffect(() => {
      if (initialTab !== "alerts") void loadCurrent(queryCity);
    }, []);

    React.useEffect(() => {
      if (tab === "forecast" && forecastRows.length === 0) {
        void loadForecast(forecastCity);
      } else if (tab === "compare" && chartRows.length === 0) {
        void loadCompare(metric);
      }
    }, [tab]);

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
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    const fHighs = forecastTableRows
      .map((r) => r.highC)
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    const fMin = fLows.length > 0 ? Math.min(...fLows) : 0;
    const fMax = fHighs.length > 0 ? Math.max(...fHighs) : fMin + 1;

    const inner = (
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {searchOpen ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void loadCurrent(queryCity);
              }}
            >
              <input
                type="text"
                value={queryCity}
                placeholder="输入城市名（上海 / Tokyo / London）"
                onChange={(e) => setQueryCity(e.target.value)}
                className="min-w-0 flex-1 rounded-full px-3 py-1 text-footnote outline-none placeholder:text-white/60"
                style={GLASS_INPUT_STYLE}
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-full px-2.5 py-1 text-caption font-medium text-white cursor-pointer disabled:opacity-50"
                style={{ background: "rgba(255,255,255,0.24)" }}
              >
                {busy ? "..." : "查询"}
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded-full px-2 py-1 text-caption text-white/75 hover:text-white cursor-pointer"
              >
                取消
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium text-white/90 hover:text-white cursor-pointer"
              style={GLASS_MODULE_STYLE}
              title="切换城市"
            >
              <svg
                aria-hidden="true"
                width={12}
                height={12}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
              </svg>
              <span>{widget?.label || queryCity || "切换城市"}</span>
            </button>
          )}
          <div
            className="flex items-center gap-0.5 rounded-full p-0.5"
            style={{ background: "rgba(0,0,0,0.16)" }}
          >
            {[
              { id: "current", label: "概览" },
              { id: "forecast", label: "预报" },
              { id: "compare", label: "对比" },
              { id: "alerts", label: alertCount === undefined ? "预警" : `预警 ${alertCount}` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setErrorMsg("");
                }}
                className="rounded-full px-2.5 py-1 text-caption transition-colors cursor-pointer"
                style={
                  tab === item.id
                    ? { background: "rgba(255,255,255,0.24)", color: "#FFFFFF" }
                    : { color: "rgba(255,255,255,0.74)" }
                }
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        {errorMsg ? (
          <div
            className="mb-3 rounded-xl px-3 py-2 text-footnote"
            style={{
              background: "rgba(239,68,68,0.24)",
              border: "1px solid rgba(254,202,202,0.35)",
            }}
          >
            {errorMsg}
          </div>
        ) : null}
        {tab === "current" ? (
          widget ? (
            <div className="space-y-3">
              {renderHeroSection(h, widget, isCompact)}
              {renderHourlyStrip(h, widget, isCompact ? 12 : 24)}
              {renderDailyList(h, widget, isCompact ? 5 : 7)}
              {renderMetricsGrid(h, widget, isCompact)}
              <div
                className="flex items-center justify-between px-1 text-caption"
                style={{ color: "rgba(255,255,255,0.62)" }}
              >
                <span>{`数据来源：${widget.source || "Open-Meteo (live)"}`}</span>
                <span>
                  {widget.observedAt ? `观测 ${widget.observedAt.replace("T", " ")}` : ""}
                </span>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center text-footnote text-white/80">
              {busy ? "正在加载实时天气..." : "点击左上角城市名搜索全球天气"}
            </div>
          )
        ) : null}
        {tab === "forecast" ? (
          <div className="space-y-3">
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void loadForecast(forecastCity);
              }}
            >
              <input
                type="text"
                value={forecastCity}
                placeholder="留空看默认 5 城 5 日，或输入城市查 7 日"
                onChange={(e) => setForecastCity(e.target.value)}
                className="min-w-0 flex-1 rounded-full px-3 py-1.5 text-footnote outline-none placeholder:text-white/60"
                style={GLASS_INPUT_STYLE}
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-full px-3 py-1.5 text-footnote font-medium text-white cursor-pointer disabled:opacity-50"
                style={{ background: "rgba(255,255,255,0.22)" }}
              >
                {busy ? "..." : "刷新"}
              </button>
            </form>
            <div
              className="divide-y divide-white/12 rounded-2xl px-3.5 py-2"
              style={GLASS_MODULE_STYLE}
            >
              {forecastTableRows.length === 0
                ? [
                    <div key="empty" className="py-6 text-center text-footnote text-white/75">
                      {busy ? "正在拉取预报..." : "暂无预报数据"}
                    </div>,
                  ]
                : forecastTableRows.map((row) => (
                    <div
                      key={`${row.cityRef}:${row.date}`}
                      className="flex items-center gap-2.5 py-2 text-footnote"
                    >
                      <span className="w-12 shrink-0 truncate font-medium">{row.city}</span>
                      <span className="w-12 shrink-0 font-mono text-caption text-white/70">
                        {String(row.date).slice(5)}
                      </span>
                      <div className="flex w-14 shrink-0 items-center gap-1">
                        {renderWeatherIcon(h, inferCodeFromLabel(row.condition), true, 16)}
                        <span className="truncate text-caption text-white/80">{row.condition}</span>
                      </div>
                      <span className="w-8 shrink-0 text-right tabular-nums text-white/72">
                        {formatTemp(row.lowC)}
                      </span>
                      {renderRangeBar(h, row.lowC, row.highC, fMin, fMax)}
                      <span className="w-8 shrink-0 text-right font-medium tabular-nums">
                        {formatTemp(row.highC)}
                      </span>
                    </div>
                  ))}
            </div>
          </div>
        ) : null}
        {tab === "compare" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "tempC", label: "温度 ℃" },
                  { id: "apparentTempC", label: "体感 ℃" },
                  { id: "rainPct", label: "降水 %" },
                  { id: "humidity", label: "湿度 %" },
                  { id: "windKmh", label: "风速" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMetric(m.id);
                    void loadCompare(m.id);
                  }}
                  className="rounded-full px-2.5 py-1 text-caption cursor-pointer"
                  style={
                    metric === m.id
                      ? {
                          background: "rgba(255,255,255,0.28)",
                          color: "#FFFFFF",
                        }
                      : { background: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.78)" }
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="space-y-2.5 rounded-2xl p-3.5" style={GLASS_MODULE_STYLE}>
              {chartRows.length === 0
                ? [
                    <div key="empty" className="py-6 text-center text-footnote text-white/75">
                      {busy ? "正在对比多城市数据..." : "暂无对比数据"}
                    </div>,
                  ]
                : chartRows.map((row) => {
                    const num = Number(row.value) || 0;
                    const barLeft = num < 0 ? ((num - chartMin) / chartSpan) * 100 : chartZeroPct;
                    const barWidth = Math.max(2, (Math.abs(num) / chartSpan) * 100);
                    return (
                      <div key={row.city} className="space-y-1">
                        <div className="flex items-center justify-between text-footnote">
                          <span className="flex items-center gap-1.5 font-medium">
                            {renderWeatherIcon(h, inferCodeFromLabel(row.condition), true, 16)}
                            {`${row.city} · ${row.condition}`}
                          </span>
                          <span className="font-mono text-caption tabular-nums text-white/85">
                            {`${num} ${METRIC_UNIT_MAP[metric] ?? ""}`.trim()}
                          </span>
                        </div>
                        <div
                          className="relative h-2 overflow-hidden rounded-full"
                          style={{ background: "rgba(0,0,0,0.18)" }}
                        >
                          {hasNegChart ? (
                            <div
                              className="absolute inset-y-0 w-px"
                              style={{
                                left: `${chartZeroPct}%`,
                                background: "rgba(255,255,255,0.45)",
                              }}
                            />
                          ) : null}
                          <div
                            className="absolute inset-y-0 rounded-full transition-all"
                            style={{
                              left: `${barLeft}%`,
                              width: `${barWidth}%`,
                              background:
                                num < 0
                                  ? "linear-gradient(90deg, #93c5fd, #60a5fa)"
                                  : "linear-gradient(90deg, #fde68a, #fb923c)",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
            </div>
          </div>
        ) : null}
        {tab === "alerts" ? <Alerts city={props.city} onCount={setAlertCount} /> : null}
      </div>
    );

    return renderSkyShell(h, widget, inner, "my-2 shadow-lg");
  };
}
