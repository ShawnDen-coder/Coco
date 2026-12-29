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
  renderDailyList,
  renderHeroSection,
  renderHourlyStrip,
  renderMetricsGrid,
} from "./web/widgets.js";
import { createWeatherWorkbench } from "./web/workbench.js";

export {
  computeTempRangeBar,
  createSharedWidgetLoader,
  extractCityFromTool,
  getWeatherTheme,
  parseWidgetFromResult,
};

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
        { selfFramed: true },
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
        { selfFramed: true },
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
        { selfFramed: true },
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
        { selfFramed: true },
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
        { selfFramed: true },
      );
    }
  },
};

export default webFacet;
