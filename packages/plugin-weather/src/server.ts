import type { RuntimePluginFacet } from "@coco/plugin-sdk/runtime";
import {
  OP_ALERTS,
  OP_CURRENT,
  OP_FORECAST,
  OPEN_METEO_FORECAST_URL,
  OPEN_METEO_GEOCODING_URL,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  WEATHER_OPENUI_COMPONENTS,
} from "./contract.js";
import { declareAlerts } from "./server/alerts.js";
import { declareForecasts } from "./server/forecast.js";
import type { ClientOptions } from "./server/open-meteo.js";
import { createWeatherClient } from "./server/open-meteo.js";
/**
 * Live Open-Meteo weather plugin (zero API key required) with:
 * - Global city geocoding (Chinese/English names or `lat,lon`) + preset coordinate cache
 * - Real current conditions, 7-day forecast (`dataRef` pagination), and multi-city comparison
 * - Persistent threshold alerts stored in host-provided `stateDir` (outside plugin checksum dir)
 * - Live threshold evaluation, mandatory previewToken + diff, and optional exit-7 test flag
 */
export function createWeatherServerFacet(
  options: Partial<ClientOptions> & { stateDir?: string } = {},
): RuntimePluginFacet {
  const fetchImpl = "fetchImpl" in options ? options.fetchImpl : globalThis.fetch;
  const now = options.now ?? (() => Date.now());

  const cacheTtlMs = options.cacheTtlMs;

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      builder.runsOf({ kind: "url", url: OPEN_METEO_FORECAST_URL });
      builder.runsOf({ kind: "url", url: OPEN_METEO_GEOCODING_URL });
      for (const spec of WEATHER_OPENUI_COMPONENTS) {
        builder.openuiComponent?.({
          ...spec,
          operations: [
            spec.name === "WeatherAlerts"
              ? OP_ALERTS
              : spec.name === "WeatherDaily"
                ? OP_FORECAST
                : OP_CURRENT,
          ],
        });
      }

      const client = createWeatherClient({ fetchImpl, now, cacheTtlMs });
      declareForecasts(builder, client, now);
      declareAlerts(builder, client, now, options.stateDir ?? builder.stateDir);
    },
  };
}

export const serverFacet = createWeatherServerFacet();
export default serverFacet;
