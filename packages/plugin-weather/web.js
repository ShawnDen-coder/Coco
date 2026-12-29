import {
  OP_CURRENT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_BLOCK_LANG,
  WEATHER_OPENUI_COMPONENTS,
} from "./contract.js";
import {
  computeTempRangeBar,
  extractCityFromTool,
  getWeatherTheme,
  parseWidgetFromResult,
} from "./web/theme.js";
import {
  createSharedWidgetLoader,
  createStandalonePart,
  renderAlertsThumbnail,
  renderAtmosphereCard,
  renderDailyList,
  renderHeroSection,
  renderHourlyStrip,
  renderMetricsGrid,
  renderSkyShell,
  renderSunCard,
  renderUvCard,
  renderWindCard,
} from "./web/widgets.js";
import { createWeatherWorkbench } from "./web/workbench.js";

export {
  computeTempRangeBar,
  createSharedWidgetLoader,
  extractCityFromTool,
  getWeatherTheme,
  parseWidgetFromResult,
};

function getSpec(name) {
  return WEATHER_OPENUI_COMPONENTS.find((c) => c.name === name);
}

function getSpecDescription(name) {
  return getSpec(name)?.description ?? name;
}

function getSpecRegistrationOpts(name) {
  const spec = getSpec(name);
  return {
    selfFramed: true,
    ...(spec?.group ? { group: spec.group } : {}),
    ...(spec?.example ? { example: spec.example } : {}),
  };
}

const PREVIEW_CITIES = ["深圳", "上海", "北京", "东京"];

function createWeatherGalleryCard(React, loadWidgetShared, Workbench) {
  const h = React.createElement;
  const RENDERERS = {
    WeatherHero: (widget) => renderHeroSection(h, widget, true),
    WeatherMetrics: (widget) => renderMetricsGrid(h, widget, true),
    WeatherHourly: (widget) => renderHourlyStrip(h, widget, 8),
    WeatherDaily: (widget) => renderDailyList(h, widget, 5),
    WeatherWind: (widget) => renderWindCard(h, widget),
    WeatherUv: (widget) => renderUvCard(h, widget),
    WeatherSun: (widget) => renderSunCard(h, widget),
    WeatherAtmosphere: (widget) => renderAtmosphereCard(h, widget),
  };

  return function WeatherGalleryCard() {
    const [city, setCity] = React.useState("深圳");
    const [showWorkbench, setShowWorkbench] = React.useState(false);
    const [widget, setWidget] = React.useState(null);
    const [errorMsg, setErrorMsg] = React.useState("");
    const [loading, setLoading] = React.useState(true);

    React.useEffect(() => {
      if (showWorkbench) return undefined;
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
    }, [city, showWorkbench]);

    if (showWorkbench) {
      return h(
        "div",
        { className: "space-y-2.5" },
        h(
          "div",
          { className: "flex items-center justify-between gap-2" },
          h("span", { className: "text-[11.5px] text-muted-foreground" }, "完整交互工作台"),
          h(
            "button",
            {
              type: "button",
              onClick: () => setShowWorkbench(false),
              className:
                "rounded-lg border border-border/70 bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted cursor-pointer",
            },
            "返回部件缩略图",
          ),
        ),
        h(Workbench, { city, compact: false }),
      );
    }

    const grouped = new Map();
    for (const spec of WEATHER_OPENUI_COMPONENTS) {
      const groupName = spec.group || "通用部件";
      const list = grouped.get(groupName) ?? [];
      list.push(spec);
      grouped.set(groupName, list);
    }

    return h(
      "div",
      { className: "space-y-3" },
      h(
        "div",
        { className: "flex flex-wrap items-center justify-between gap-2" },
        h(
          "div",
          { className: "flex flex-wrap items-center gap-1" },
          ...PREVIEW_CITIES.map((name) =>
            h(
              "button",
              {
                key: name,
                type: "button",
                onClick: () => setCity(name),
                className: `rounded-full px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
                  city === name
                    ? "bg-foreground text-background font-medium"
                    : "border border-border/70 bg-background/60 text-muted-foreground hover:text-foreground"
                }`,
              },
              name,
            ),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => setShowWorkbench(true),
            className:
              "rounded-lg border border-border/70 bg-background/80 px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted cursor-pointer",
          },
          "打开完整工作台",
        ),
      ),
      errorMsg
        ? h(
            "div",
            {
              className:
                "rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11.5px] text-red-700 dark:text-red-300",
            },
            errorMsg,
          )
        : null,
      ...[...grouped.entries()].map(([groupName, specs]) =>
        h(
          "div",
          { key: groupName, className: "space-y-1.5" },
          h(
            "div",
            {
              className:
                "flex items-center gap-1.5 px-0.5 text-[11px] font-medium text-muted-foreground",
            },
            h("span", null, groupName),
            h("span", { className: "font-mono text-[10px] opacity-70" }, String(specs.length)),
          ),
          h(
            "div",
            { className: "grid grid-cols-1 gap-2 sm:grid-cols-2" },
            ...specs.map((spec) => {
              const renderBody = RENDERERS[spec.name];
              const previewNode =
                spec.name === "WeatherAlerts"
                  ? renderAlertsThumbnail(h, city)
                  : widget && renderBody
                    ? renderSkyShell(h, widget, renderBody(widget))
                    : renderSkyShell(
                        h,
                        null,
                        h(
                          "div",
                          { className: "py-4 text-center text-[11px] text-white/80" },
                          loading ? `正在加载 ${city}...` : "暂无预览",
                        ),
                      );
              return h(
                "div",
                {
                  key: spec.name,
                  className:
                    "overflow-hidden rounded-xl border border-border/60 bg-background/50 p-2 space-y-1.5",
                },
                h(
                  "div",
                  { className: "relative h-[116px] overflow-hidden rounded-lg" },
                  h(
                    "div",
                    {
                      className: "pointer-events-none origin-top-left",
                      style: { width: "138%", transform: "scale(0.72)" },
                    },
                    previewNode,
                  ),
                ),
                h(
                  "div",
                  { className: "flex items-center justify-between gap-2 px-0.5" },
                  h(
                    "span",
                    { className: "truncate font-mono text-[11px] font-medium text-foreground" },
                    spec.name,
                  ),
                  h(
                    "span",
                    {
                      className:
                        "shrink-0 rounded bg-muted px-1.5 py-0.5 text-[9.5px] text-muted-foreground",
                    },
                    groupName,
                  ),
                ),
              );
            }),
          ),
        ),
      ),
    );
  };
}

export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const h = host.React.createElement;
    const loadWidgetShared = createSharedWidgetLoader(host.invokeOperation);
    const Workbench = createWeatherWorkbench(host.React, host.invokeOperation, loadWidgetShared);
    const FallbackHeroPart = createStandalonePart(
      host.React,
      loadWidgetShared,
      (ce, widget, opts) => renderHeroSection(ce, widget, Boolean(opts.compact)),
    );

    const WeatherGallery = createWeatherGalleryCard(host.React, loadWidgetShared, Workbench);
    builder.settingsCard?.(() => h(WeatherGallery));

    // Lightweight fallback card when the Agent calls `studio_weather_current` without composing OpenUI parts.
    // The full 4-tab Workbench lives in Extensions settings and explicit ```weather-card blocks.
    builder.toolCardRenderer?.(OP_CURRENT, ({ tool }) => {
      const city = extractCityFromTool(tool) || "上海";
      return h(FallbackHeroPart, {
        key: city,
        city,
        options: { compact: true },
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
      const { defineComponent, z, useIsStreaming } = host.openui;
      const HeroPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget, opts) => renderHeroSection(ce, widget, Boolean(opts.compact)),
        useIsStreaming,
      );
      const HourlyPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget, opts) => renderHourlyStrip(ce, widget, opts.hours ?? 12),
        useIsStreaming,
      );
      const DailyPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget, opts) => renderDailyList(ce, widget, opts.days ?? 7),
        useIsStreaming,
      );
      const WindPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget) => renderWindCard(ce, widget),
        useIsStreaming,
      );
      const UvPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget) => renderUvCard(ce, widget),
        useIsStreaming,
      );
      const SunPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget) => renderSunCard(ce, widget),
        useIsStreaming,
      );
      const AtmospherePart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget) => renderAtmosphereCard(ce, widget),
        useIsStreaming,
      );
      const MetricsPart = createStandalonePart(
        host.React,
        loadWidgetShared,
        (ce, widget, opts) => renderMetricsGrid(ce, widget, opts.compact !== false),
        useIsStreaming,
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
        getSpecRegistrationOpts("WeatherHero"),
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
        getSpecRegistrationOpts("WeatherMetrics"),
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
        getSpecRegistrationOpts("WeatherHourly"),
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
        getSpecRegistrationOpts("WeatherDaily"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherWind",
          description: getSpecDescription("WeatherWind"),
          props: z.object({
            city: z.string(),
          }),
          component: ({ props }) => h(WindPart, { city: props.city }),
        }),
        getSpecRegistrationOpts("WeatherWind"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherUv",
          description: getSpecDescription("WeatherUv"),
          props: z.object({
            city: z.string(),
          }),
          component: ({ props }) => h(UvPart, { city: props.city }),
        }),
        getSpecRegistrationOpts("WeatherUv"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherSun",
          description: getSpecDescription("WeatherSun"),
          props: z.object({
            city: z.string(),
          }),
          component: ({ props }) => h(SunPart, { city: props.city }),
        }),
        getSpecRegistrationOpts("WeatherSun"),
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherAtmosphere",
          description: getSpecDescription("WeatherAtmosphere"),
          props: z.object({
            city: z.string(),
          }),
          component: ({ props }) => h(AtmospherePart, { city: props.city }),
        }),
        getSpecRegistrationOpts("WeatherAtmosphere"),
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
        getSpecRegistrationOpts("WeatherAlerts"),
      );
    }
  },
};

export default webFacet;
