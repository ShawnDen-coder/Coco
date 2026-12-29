import {
  DEMO_CITIES,
  OP_ALERTS,
  OP_COMPARE,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_BLOCK_LANG,
} from "./contract.js";

function createWeatherWorkbench(React, invokeOperation) {
  const h = React.createElement;

  return function WeatherWorkbench() {
    const [tab, setTab] = React.useState("compare");
    const [metric, setMetric] = React.useState("tempC");
    const [chartRows, setChartRows] = React.useState([]);
    const [forecastRows, setForecastRows] = React.useState([]);
    const [alerts, setAlerts] = React.useState([]);
    const [city, setCity] = React.useState("Shanghai");
    const [minTempC, setMinTempC] = React.useState("6");
    const [maxTempC, setMaxTempC] = React.useState("34");
    const [rainThresholdPct, setRainThresholdPct] = React.useState("75");
    const [simulateUnknown, setSimulateUnknown] = React.useState(false);
    const [preview, setPreview] = React.useState(null);
    const [statusMsg, setStatusMsg] = React.useState("");
    const [busy, setBusy] = React.useState(false);

    const loadAll = React.useCallback(async () => {
      const [cmpRes, fcRes, alRes] = await Promise.all([
        invokeOperation(OP_COMPARE, { metric }),
        invokeOperation(OP_FORECAST, {}),
        invokeOperation(OP_ALERTS, {}),
      ]);
      if (cmpRes?.outcome === "confirmed") setChartRows(cmpRes.data?.records ?? []);
      if (fcRes?.outcome === "confirmed") setForecastRows(fcRes.data?.records ?? []);
      if (alRes?.outcome === "confirmed") setAlerts(alRes.data?.records ?? []);
    }, [metric]);

    React.useEffect(() => {
      void loadAll();
    }, [loadAll]);

    const handlePreview = async () => {
      setBusy(true);
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_PREVIEW_ALERT, {
          city,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
        });
        if (res?.outcome === "confirmed") {
          setPreview(res.data);
        } else {
          setStatusMsg(res?.errorMessage || "预览失败");
        }
      } finally {
        setBusy(false);
      }
    };

    const handleApply = async () => {
      if (!preview?.previewToken) return;
      setBusy(true);
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_SET_ALERT, {
          city,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
          previewToken: preview.previewToken,
          simulateUnknown,
        });
        if (res?.outcome === "confirmed") {
          setStatusMsg(`已保存 ${city} 预警规则`);
          setPreview(null);
          await loadAll();
        } else if (res?.outcome === "unknown") {
          setStatusMsg(`结果未知（模拟 exit 7）：${res.recoveryHint || "请先核验"}`);
          setPreview(null);
        } else {
          setStatusMsg(res?.errorMessage || "保存失败");
        }
      } finally {
        setBusy(false);
      }
    };

    const maxChart = Math.max(1, ...chartRows.map((r) => Number(r.value) || 0));

    return h(
      "div",
      { className: "space-y-4 text-[12px]" },
      h(
        "div",
        { className: "flex items-center gap-1 border-b border-border/70" },
        ...[
          { id: "compare", label: "对比图" },
          { id: "forecast", label: "预报" },
          { id: "alerts", label: `预警 (${alerts.length})` },
        ].map((item) =>
          h(
            "button",
            {
              key: item.id,
              type: "button",
              onClick: () => setTab(item.id),
              className: `relative px-3 pb-2 pt-1 text-[12px] cursor-pointer ${
                tab === item.id
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`,
            },
            item.label,
            tab === item.id
              ? h("span", {
                  className:
                    "absolute inset-x-2 bottom-[-1px] h-[1.5px] rounded-full bg-foreground",
                })
              : null,
          ),
        ),
      ),
      tab === "compare"
        ? h(
            "div",
            { className: "space-y-3" },
            h(
              "div",
              { className: "flex flex-wrap gap-1.5" },
              ...[
                { id: "tempC", label: "温度℃" },
                { id: "rainPct", label: "降水%" },
                { id: "humidity", label: "湿度%" },
                { id: "windKmh", label: "风速" },
              ].map((m) =>
                h(
                  "button",
                  {
                    key: m.id,
                    type: "button",
                    onClick: () => setMetric(m.id),
                    className: `rounded-md px-2.5 py-1 text-[11px] cursor-pointer ${
                      metric === m.id
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    }`,
                  },
                  m.label,
                ),
              ),
            ),
            h(
              "div",
              { className: "space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3" },
              ...chartRows.map((row) =>
                h(
                  "div",
                  { key: row.city, className: "space-y-1" },
                  h(
                    "div",
                    { className: "flex items-center justify-between" },
                    h("span", { className: "text-foreground" }, row.city),
                    h(
                      "span",
                      { className: "font-mono text-[11px] text-muted-foreground tabular-nums" },
                      String(row.value),
                    ),
                  ),
                  h(
                    "div",
                    { className: "h-2 overflow-hidden rounded-full bg-muted" },
                    h("div", {
                      className: "h-full rounded-full bg-primary transition-all",
                      style: {
                        width: `${Math.max(2, ((Number(row.value) || 0) / maxChart) * 100)}%`,
                      },
                    }),
                  ),
                ),
              ),
            ),
          )
        : null,
      tab === "forecast"
        ? h(
            "div",
            { className: "overflow-x-auto rounded-xl border border-border/70" },
            h(
              "table",
              { className: "w-full border-collapse text-left text-[11px]" },
              h(
                "thead",
                { className: "bg-muted/45 text-muted-foreground" },
                h(
                  "tr",
                  null,
                  h("th", { className: "px-2.5 py-1.5" }, "城市"),
                  h("th", { className: "px-2.5 py-1.5" }, "日期"),
                  h("th", { className: "px-2.5 py-1.5" }, "温差"),
                  h("th", { className: "px-2.5 py-1.5" }, "天气"),
                ),
              ),
              h(
                "tbody",
                { className: "divide-y divide-border/50" },
                ...forecastRows
                  .slice(0, 8)
                  .map((row) =>
                    h(
                      "tr",
                      { key: `${row.cityRef}:${row.date}` },
                      h("td", { className: "px-2.5 py-1.5 text-foreground" }, row.city),
                      h(
                        "td",
                        { className: "px-2.5 py-1.5 font-mono text-muted-foreground" },
                        row.date,
                      ),
                      h(
                        "td",
                        { className: "px-2.5 py-1.5 font-mono tabular-nums" },
                        `${row.lowC}–${row.highC}℃`,
                      ),
                      h("td", { className: "px-2.5 py-1.5" }, row.condition),
                    ),
                  ),
              ),
            ),
          )
        : null,
      tab === "alerts"
        ? h(
            "div",
            { className: "space-y-3" },
            h(
              "div",
              { className: "grid grid-cols-2 gap-2" },
              h(
                "label",
                { className: "space-y-1" },
                h("span", { className: "text-[11px] text-muted-foreground" }, "城市"),
                h(
                  "select",
                  {
                    value: city,
                    onChange: (e) => {
                      setCity(e.target.value);
                      setPreview(null);
                    },
                    className:
                      "w-full rounded-lg border border-border bg-background px-2 py-1 text-[12px]",
                  },
                  ...DEMO_CITIES.map((c) =>
                    h("option", { key: c.city, value: c.city }, `${c.label} (${c.city})`),
                  ),
                ),
              ),
              h(
                "label",
                { className: "space-y-1" },
                h("span", { className: "text-[11px] text-muted-foreground" }, "降水阈值 %"),
                h("input", {
                  type: "number",
                  value: rainThresholdPct,
                  onChange: (e) => {
                    setRainThresholdPct(e.target.value);
                    setPreview(null);
                  },
                  className:
                    "w-full rounded-lg border border-border bg-background px-2 py-1 text-[12px]",
                }),
              ),
              h(
                "label",
                { className: "space-y-1" },
                h("span", { className: "text-[11px] text-muted-foreground" }, "低温 ℃"),
                h("input", {
                  type: "number",
                  value: minTempC,
                  onChange: (e) => {
                    setMinTempC(e.target.value);
                    setPreview(null);
                  },
                  className:
                    "w-full rounded-lg border border-border bg-background px-2 py-1 text-[12px]",
                }),
              ),
              h(
                "label",
                { className: "space-y-1" },
                h("span", { className: "text-[11px] text-muted-foreground" }, "高温 ℃"),
                h("input", {
                  type: "number",
                  value: maxTempC,
                  onChange: (e) => {
                    setMaxTempC(e.target.value);
                    setPreview(null);
                  },
                  className:
                    "w-full rounded-lg border border-border bg-background px-2 py-1 text-[12px]",
                }),
              ),
            ),
            h(
              "label",
              { className: "flex items-center gap-2 text-[11px] text-muted-foreground" },
              h("input", {
                type: "checkbox",
                checked: simulateUnknown,
                onChange: (e) => setSimulateUnknown(e.target.checked),
              }),
              "模拟退出码 7（测试 RecoveryCard 未知结果流程）",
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
                    "rounded-lg border border-border bg-background px-3 py-1.5 text-[12px] hover:bg-muted cursor-pointer",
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
                        "rounded-lg bg-foreground px-3 py-1.5 text-[12px] text-background hover:bg-foreground/90 cursor-pointer",
                    },
                    "确认保存",
                  )
                : null,
            ),
            preview
              ? h(
                  "div",
                  {
                    className:
                      "space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 font-mono text-[11px]",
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
                  { className: "rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] text-foreground" },
                  statusMsg,
                )
              : null,
          )
        : null,
    );
  };
}

export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const Workbench = createWeatherWorkbench(host.React, host.invokeOperation);
    builder.settingsCard?.(() => host.React.createElement(Workbench));
    builder.blockRenderer(WEATHER_BLOCK_LANG, () => host.React.createElement(Workbench));
  },
};

export default webFacet;
