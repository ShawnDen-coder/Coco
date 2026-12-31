import {
  type City,
  OPEN_METEO_FORECAST_URL,
  OPEN_METEO_GEOCODING_URL,
  PRESET_CITIES,
} from "../contract.js";

export interface ClientOptions {
  fetchImpl: typeof fetch | null | undefined;
  now: () => number;
  cacheTtlMs?: number;
}
type Measurement = number | null;
type Series<K extends string> = Partial<Record<K, Measurement[]>> & { time?: string[] };
export interface Forecast {
  fetchedAt: string;
  timezone?: string;
  current?: Partial<
    Record<
      | "temperature_2m"
      | "relative_humidity_2m"
      | "apparent_temperature"
      | "precipitation"
      | "weather_code"
      | "wind_speed_10m"
      | "wind_direction_10m"
      | "surface_pressure"
      | "is_day",
      Measurement
    >
  > & { time?: string };
  daily?: Series<
    | "weather_code"
    | "temperature_2m_max"
    | "temperature_2m_min"
    | "precipitation_probability_max"
    | "wind_speed_10m_max"
    | "uv_index_max"
  > & { sunrise?: string[]; sunset?: string[] };
  hourly?: Series<
    | "temperature_2m"
    | "weather_code"
    | "precipitation_probability"
    | "precipitation"
    | "wind_speed_10m"
    | "is_day"
  >;
}
type CacheEntry<T> = { value: T; expiresAt: number };
export type WeatherClient = ReturnType<typeof createWeatherClient>;

const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const COORD_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

function createAbortSignal(callerSignal?: AbortSignal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  if (!callerSignal) return timeout;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

export function normalizeCityKey(name: string) {
  const preset = findPresetCity(name);
  return preset ? preset.city.toLowerCase() : name.trim().toLowerCase();
}

export function findPresetCity(raw: string) {
  const key = raw.trim().toLowerCase();
  return (
    PRESET_CITIES.find((item) => item.city.toLowerCase() === key || item.label === raw.trim()) ??
    null
  );
}

export function createWeatherClient({
  fetchImpl,
  now,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
}: ClientOptions) {
  const geocodeCache = new Map<string, CacheEntry<City>>();
  const weatherCache = new Map<string, CacheEntry<Forecast>>();
  const fetchJson = async (url: string, signal?: AbortSignal): Promise<unknown> => {
    if (typeof fetchImpl !== "function") {
      throw new Error("当前运行环境不支持 fetch 网络请求");
    }
    const res = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: createAbortSignal(signal),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
    }
    return await res.json();
  };

  const resolveLocation = async (rawInput: string, signal?: AbortSignal): Promise<City> => {
    const text = String(rawInput ?? "").trim();
    if (!text) throw new Error("城市名不能为空");

    const coordMatch = text.match(COORD_RE);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return {
          city: `${lat.toFixed(2)},${lon.toFixed(2)}`,
          label: `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
          lat,
          lon,
          country: "",
        };
      }
    }

    const preset = findPresetCity(text);
    if (preset) return preset;

    const cacheKey = normalizeCityKey(text);
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > now()) {
      return cached.value;
    }

    const url = `${OPEN_METEO_GEOCODING_URL}v1/search?name=${encodeURIComponent(text)}&count=1&language=zh&format=json`;
    const payload = (await fetchJson(url, signal)) as { results?: unknown[] } | null;
    const hit = Array.isArray(payload?.results)
      ? (payload.results[0] as Record<string, unknown> | undefined)
      : undefined;
    if (!hit || typeof hit.latitude !== "number" || typeof hit.longitude !== "number") {
      throw new Error(`未找到城市「${text}」，请尝试更完整的中英文城市名或「纬度,经度」`);
    }

    const location = {
      city: String(hit.name || text),
      label: String(hit.name || text),
      lat: hit.latitude,
      lon: hit.longitude,
      country: typeof hit.country === "string" ? hit.country : "",
    };
    geocodeCache.set(cacheKey, { value: location, expiresAt: now() + GEOCODE_CACHE_TTL_MS });
    return location;
  };

  const fetchForecast = async (
    location: City,
    days: number,
    signal?: AbortSignal,
    opts: { includeHourly?: boolean } = {},
  ): Promise<Forecast> => {
    const includeHourly = Boolean(opts.includeHourly);
    const cacheKey = `${location.lat.toFixed(3)},${location.lon.toFixed(3)}:${days}:${includeHourly ? "h" : "d"}`;
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > now()) {
      return cached.value;
    }

    const params = new URLSearchParams({
      latitude: String(location.lat),
      longitude: String(location.lon),
      current:
        "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure,is_day",
      daily:
        "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset",
      timezone: "auto",
      forecast_days: String(days),
    });
    if (includeHourly) {
      params.set(
        "hourly",
        "temperature_2m,weather_code,precipitation_probability,precipitation,wind_speed_10m,is_day",
      );
    }
    const url = `${OPEN_METEO_FORECAST_URL}v1/forecast?${params.toString()}`;
    const data = (await fetchJson(url, signal)) as Omit<Forecast, "fetchedAt">;
    const entry = {
      ...data,
      fetchedAt: new Date(now()).toISOString(),
    };
    weatherCache.set(cacheKey, { value: entry, expiresAt: now() + cacheTtlMs });
    return entry;
  };

  return { resolveLocation, fetchForecast };
}
