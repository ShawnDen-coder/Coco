import {
  OP_ALERTS,
  OP_COMPARE,
  OP_DELETE_ALERT,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
} from "../contract.js";
import { renderWeatherIcon } from "./icons.js";
import { formatTemp, GLASS_INPUT_STYLE, GLASS_MODULE_STYLE, inferCodeFromLabel } from "./theme.js";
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

export function createWeatherWorkbench(React, invokeOperation, loadWidgetShared) {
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
                          `${num} ${METRIC_UNIT_MAP[metric] ?? ""}`.trim(),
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
