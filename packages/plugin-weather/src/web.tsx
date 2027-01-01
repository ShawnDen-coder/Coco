import {
  DEFAULT_COMPARE_CITIES,
  OP_CURRENT,
  OP_FORECAST,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_BLOCK_LANG,
  WEATHER_OPENUI_COMPONENTS,
} from "./contract.js";
import { createWeatherAlerts } from "./web/alerts.js";
import {
  computeTempRangeBar,
  extractCityFromTool,
  getWeatherTheme,
  parseWidgetFromResult,
} from "./web/theme.js";
import type { Builder, CreateElement, Host } from "./web/types.js";
import {
  createSharedWidgetLoader,
  createStandalonePart,
  renderAtmosphereCard,
  renderDailyList,
  renderForecastCards,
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

function getSpec(name: string) {
  return WEATHER_OPENUI_COMPONENTS.find((c) => c.name === name);
}

function getSpecDescription(name: string) {
  return getSpec(name)?.description ?? name;
}

const summaryWidgets = new Set([
  "WeatherHero",
  "WeatherWind",
  "WeatherUv",
  "WeatherSun",
  "WeatherAtmosphere",
]);

function previewWidget(value: unknown, city?: string) {
  if (!value || typeof value !== "object") return null;
  const preview = value as Record<string, unknown>;
  if (preview?.type !== "CityWeather" || !city?.trim()) return null;
  const widget = parseWidgetFromResult({ data: preview });
  if (!widget) return null;
  const requested = city.trim().toLowerCase();
  if (![widget.city, widget.label].some((name) => name.trim().toLowerCase() === requested))
    return null;
  const time = widget.observedAt?.split("T")[1]?.slice(0, 5);
  if (time && widget.sunrise && widget.sunset)
    widget.isDay = time >= widget.sunrise && time < widget.sunset;
  const country = typeof preview.城市 === "string" && preview.城市.match(/\(([^()]*)\)$/)?.[1];
  if (country) widget.country = country;
  return widget;
}

function previewHero(h: CreateElement, preview: unknown, city?: string, compact?: boolean) {
  const widget = previewWidget(preview, city);
  if (!widget || !Number.isFinite(widget.tempC)) return null;
  return renderSkyShell(h, widget, renderHeroSection(h, widget, compact));
}

function getSpecRegistrationOpts(name: string) {
  const spec = getSpec(name);
  return {
    selfFramed: true,
    ...(summaryWidgets.has(name) ? { responseLayout: "summary" as const } : {}),
    ...(spec?.group ? { group: spec.group } : {}),
    ...(spec?.example ? { example: spec.example } : {}),
  };
}

export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder: Builder, host: Host) {
    const { React } = host;
    const h = React.createElement;
    const loadWidgetShared = createSharedWidgetLoader(host.invokeOperation);
    const Alerts = createWeatherAlerts(React, host.invokeOperation);
    const Workbench = createWeatherWorkbench(React, host.invokeOperation, loadWidgetShared);
    builder.appView?.(
      {
        id: "alerts",
        title: "管理天气预警",
        presentation: "inline",
        description: "查看最新预警规则，预览、新增或删除阈值。",
      },
      () => (
        <div className="p-3 pt-11">
          <Alerts inline />
        </div>
      ),
    );
    if (host.renderViewLink) {
      builder.appView(
        { id: "weather", title: "查看最新天气", presentation: "inline" },
        ({ draft }) => (
          <div className="pt-10">
            <Workbench
              city={typeof draft?.city === "string" ? draft.city : undefined}
              initialTab={typeof draft?.tab === "string" ? draft.tab : undefined}
              compact={draft?.compact !== false}
            />
          </div>
        ),
        { requires: "draft" },
      );
      builder.appView(
        { id: "city-alerts", title: "管理天气预警", presentation: "inline" },
        ({ draft }) => (
          <div className="p-3 pt-11">
            <Alerts inline city={typeof draft?.city === "string" ? draft.city : undefined} />
          </div>
        ),
        { requires: "draft" },
      );
    }
    const FallbackHeroPart = createStandalonePart(React, loadWidgetShared, (ce, widget, opts) =>
      renderHeroSection(ce, widget, Boolean(opts.compact)),
    );

    // Lightweight fallback card when the Agent calls `studio_weather_current` without composing OpenUI parts.
    builder.toolCardRenderer?.(
      OP_CURRENT,
      ({ tool }) => {
        const city = extractCityFromTool(tool);
        if (tool.output) {
          try {
            const receipt = JSON.parse(tool.output);
            const hero = receipt.ok === true && previewHero(h, receipt.preview, city, true);
            if (hero) return hero;
          } catch {
            // Legacy tool output may not contain a complete receipt.
          }
        }
        if (!city) return null;
        return <FallbackHeroPart key={city} city={city} options={{ compact: true }} />;
      },
      { responseLayout: "summary" },
    );

    const useDataSnapshot = host.openui?.useDataSnapshot;
    if (useDataSnapshot) {
      builder.toolCardRenderer?.(OP_FORECAST, function ForecastCard({ tool, refreshButton }) {
        // The operation returns at most seven days per city. Never refetch live data on replay.
        const { page, loading, expired, error } = useDataSnapshot(tool.dataRef, {
          limit: DEFAULT_COMPARE_CITIES.length * 7,
        });
        if (error)
          return (
            <div className="flex items-center gap-2 text-footnote">
              {error}
              {expired && refreshButton}
            </div>
          );
        if (tool.dataRef && (loading || page?.dataRef !== tool.dataRef))
          return <span role="status">正在读取天气预报…</span>;
        let rows = page?.data;
        if (!tool.dataRef) {
          try {
            rows = JSON.parse(tool.output ?? "")?.preview;
          } catch {
            rows = null;
          }
        }
        return renderForecastCards(h, rows);
      });
    }

    // Historical fences resolve to a click, not a live workbench on replay.
    builder.blockRenderer(WEATHER_BLOCK_LANG, (props) => {
      if (!props.closed) return <span role="status">正在生成天气入口…</span>;
      let spec: Record<string, unknown>;
      try {
        spec = JSON.parse(props.code);
        if (
          !spec ||
          typeof spec !== "object" ||
          Array.isArray(spec) ||
          (spec.city !== undefined && typeof spec.city !== "string") ||
          (spec.tab !== undefined &&
            !["current", "forecast", "compare", "alerts"].includes(String(spec.tab)))
        )
          throw Error();
      } catch {
        return <span role="alert">无法读取天气入口，请重新查询。</span>;
      }
      if (host.renderViewLink)
        return host.renderViewLink("weather", {
          city: spec.city,
          tab: spec.tab,
          compact: spec.compact,
        }) as React.ReactNode;
      return (
        <Workbench
          city={typeof spec.city === "string" ? spec.city : undefined}
          initialTab={typeof spec.tab === "string" ? spec.tab : undefined}
          compact={typeof spec.compact === "boolean" ? spec.compact : true}
        />
      );
    });

    // Composable OpenUI Lang widgets (schema shared with server prompt via `WEATHER_OPENUI_COMPONENTS`).
    if (host.openui?.defineComponent && host.openui?.z && builder.openuiComponent) {
      const { defineComponent, z, useIsStreaming } = host.openui;
      const useTurnPreviews = host.useTurnPreviews ?? (() => []);
      function useObservation(city: string) {
        const previews = useTurnPreviews(OP_CURRENT);
        for (const value of previews) {
          const widget = previewWidget(value, city);
          if (widget) return widget;
        }
        return null;
      }
      const HeroPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget, opts) => renderHeroSection(ce, widget, Boolean(opts.compact)),
        useIsStreaming,
        useObservation,
      );
      const HourlyPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget, opts) => renderHourlyStrip(ce, widget, opts.hours ?? 12),
        useIsStreaming,
        useObservation,
      );
      const DailyPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget, opts) => renderDailyList(ce, widget, opts.days ?? 7),
        useIsStreaming,
        useObservation,
      );
      const WindPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget) => renderWindCard(ce, widget),
        useIsStreaming,
        useObservation,
      );
      const UvPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget) => renderUvCard(ce, widget),
        useIsStreaming,
        useObservation,
      );
      const SunPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget) => renderSunCard(ce, widget),
        useIsStreaming,
        useObservation,
      );
      const AtmospherePart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget) => renderAtmosphereCard(ce, widget),
        useIsStreaming,
        useObservation,
      );
      const MetricsPart = createStandalonePart(
        React,
        loadWidgetShared,
        (ce, widget, opts) => renderMetricsGrid(ce, widget, opts.compact !== false),
        useIsStreaming,
        useObservation,
      );

      builder.openuiComponent(
        defineComponent({
          name: "WeatherHero",
          description: getSpecDescription("WeatherHero"),
          props: z.object({
            city: z.string(),
            compact: z.boolean().optional(),
          }),
          component: function WeatherHero({ props }) {
            const previews = useTurnPreviews(OP_CURRENT);
            for (const preview of previews) {
              const hero = previewHero(h, preview, props.city, props.compact);
              if (hero) return hero;
            }
            return <HeroPart city={props.city} options={{ compact: props.compact }} />;
          },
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
          component: ({ props }) => (
            <MetricsPart city={props.city} options={{ compact: props.compact }} />
          ),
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
          component: function WeatherHourly({ props }) {
            const previews = useTurnPreviews(OP_CURRENT);
            for (const preview of previews) {
              const widget = previewWidget(preview, props.city);
              if (!widget?.hourly.length) continue;
              return renderSkyShell(h, widget, renderHourlyStrip(h, widget, props.hours ?? 12));
            }
            return <HourlyPart city={props.city} options={{ hours: props.hours }} />;
          },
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
          component: function WeatherDaily({ props }) {
            const ref = host.useTurnDataRef?.(OP_FORECAST);
            const snapshot = useDataSnapshot?.(ref, { limit: DEFAULT_COMPARE_CITIES.length * 7 });
            if (
              ref &&
              snapshot &&
              !snapshot.error &&
              (snapshot.loading || snapshot.page?.dataRef !== ref)
            )
              return <span role="status">正在读取天气预报…</span>;
            const rows = ref && snapshot?.page?.dataRef === ref ? snapshot.page.data : null;
            if (Array.isArray(rows)) {
              const city = props.city.trim().toLowerCase();
              const matches = rows.filter(
                (row) =>
                  row?.type === "WeatherDay" &&
                  typeof row.date === "string" &&
                  [row.city, row.cityRef].some(
                    (name) =>
                      typeof name === "string" &&
                      name
                        .replace(/^City\//, "")
                        .trim()
                        .toLowerCase() === city,
                  ),
              );
              if (matches.length)
                return renderForecastCards(
                  h,
                  matches.slice(0, Math.max(1, Math.min(7, props.days ?? 7))),
                );
            }
            return <DailyPart city={props.city} options={{ days: props.days ?? 7 }} />;
          },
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
          component: ({ props }) => <WindPart city={props.city} />,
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
          component: ({ props }) => <UvPart city={props.city} />,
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
          component: ({ props }) => <SunPart city={props.city} />,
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
          component: ({ props }) => <AtmospherePart city={props.city} />,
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
            host.renderViewLink ? (
              <>
                {props.city && <span>{props.city} · </span>}
                {host.renderViewLink("city-alerts", { city: props.city }) as React.ReactNode}
              </>
            ) : (
              <span>请在天气预警中管理规则。</span>
            ),
        }),
        getSpecRegistrationOpts("WeatherAlerts"),
      );
    }
  },
};

export default webFacet;
