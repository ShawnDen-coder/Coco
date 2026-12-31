export const PLUGIN_NAME = "studio.weather";
export const PLUGIN_VERSION = "0.2.0";

export const OP_FORECAST = "studio.weather.forecast";
export const OP_CURRENT = "studio.weather.current";
export const OP_COMPARE = "studio.weather.compare";
export const OP_ALERTS = "studio.weather.alerts";
export const OP_PREVIEW_ALERT = "studio.weather.preview_alert";
export const OP_SET_ALERT = "studio.weather.set_alert";
export const OP_DELETE_ALERT = "studio.weather.delete_alert";

export const WEATHER_BLOCK_LANG = "weather-card";

/**
 * Shared composable OpenUI component catalog (single source of truth for
 * server-side prompt generation in `server.js` and runtime registration in `web.js`).
 */
export const WEATHER_OPENUI_COMPONENTS = [
  {
    name: "WeatherHero",
    group: "核心概览",
    description:
      "iOS 风格实时天气主视觉卡片（大字温度、昼夜天空渐变、天气图标、最高/最低温与体感）。当用户询问某城市当前天气、气温或冷暖时优先单独使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名，如 深圳 / Tokyo" },
      { name: "compact", type: "boolean", description: "是否紧凑高度（可选）" },
    ],
    example: [
      'root = Card("深圳 · 实时天气", null, [], null, null, [hero])',
      'hero = WeatherHero("深圳", false)',
    ].join("\n"),
  },
  {
    name: "WeatherMetrics",
    group: "核心概览",
    description:
      "完整 6 宫格毛玻璃天气指标总览（体感、湿度、风速、日出日落、紫外线、气压降水）。仅在用户明确要看全部详细指标时使用；单项指标请改用 WeatherWind / WeatherUv / WeatherSun / WeatherAtmosphere。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      { name: "compact", type: "boolean", description: "true 为 2 列，false 为 3 列" },
    ],
    example: [
      'root = Card("深圳 · 全部指标", null, [], null, null, [metrics])',
      'metrics = WeatherMetrics("深圳", true)',
    ].join("\n"),
  },
  {
    name: "WeatherHourly",
    group: "趋势预报",
    description:
      "逐小时预报条（时间、图标、降水概率、温度）。先用 studio.weather.current 传 hours 查询，从本轮逐小时结果判断几点下雨。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      {
        name: "hours",
        type: "number",
        description: "显示小时数，默认 12，最大 48，不超过本轮查询时长",
      },
    ],
    example: [
      'root = Card("深圳 · 逐时预报", null, [], null, null, [hourly])',
      'hourly = WeatherHourly("深圳", 12)',
    ].join("\n"),
  },
  {
    name: "WeatherDaily",
    group: "趋势预报",
    description:
      "多日天气预报列表，带整周对齐的渐变温度范围条与当前温度白点。仅当用户询问未来几天或本周天气时使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      { name: "days", type: "number", description: "显示天数，默认 7，范围 1–7" },
    ],
    example: [
      'root = Card("深圳 · 未来 7 日", null, [], null, null, [daily])',
      'daily = WeatherDaily("深圳", 7)',
    ].join("\n"),
  },
  {
    name: "WeatherWind",
    group: "单项指标",
    description:
      "独立风速与风向罗盘卡片（风速、箭头角度、方位标签）。当用户只问风力、风速或风向时优先使用。",
    args: [{ name: "city", type: "string", required: true, description: "城市名" }],
    example: [
      'root = Card("深圳 · 风力", null, [], null, null, [wind])',
      'wind = WeatherWind("深圳")',
    ].join("\n"),
  },
  {
    name: "WeatherUv",
    group: "单项指标",
    description:
      "独立紫外线 UV 指数卡片（数值、等级与渐变刻度条）。当用户只问紫外线、防晒指数时优先使用。",
    args: [{ name: "city", type: "string", required: true, description: "城市名" }],
    example: [
      'root = Card("深圳 · 紫外线", null, [], null, null, [uv])',
      'uv = WeatherUv("深圳")',
    ].join("\n"),
  },
  {
    name: "WeatherSun",
    group: "单项指标",
    description:
      "独立日出日落卡片（日出/日落时间与太阳弧线进度）。当用户询问日出、日落或日照时段时优先使用。",
    args: [{ name: "city", type: "string", required: true, description: "城市名" }],
    example: [
      'root = Card("深圳 · 日出日落", null, [], null, null, [sun])',
      'sun = WeatherSun("深圳")',
    ].join("\n"),
  },
  {
    name: "WeatherAtmosphere",
    group: "单项指标",
    description:
      "独立湿度、降水概率与气压/降水量双栏卡片。当用户询问湿度、闷热程度、降水量或气压时优先使用。",
    args: [{ name: "city", type: "string", required: true, description: "城市名" }],
    example: [
      'root = Card("深圳 · 湿度与气压", null, [], null, null, [atmo])',
      'atmo = WeatherAtmosphere("深圳")',
    ].join("\n"),
  },
  {
    name: "WeatherAlerts",
    group: "规则管理",
    description:
      "天气预警规则交互面板（查看实时触发状态、预览 Diff、新增/删除阈值规则）。当用户询问或管理天气预警时使用。",
    args: [{ name: "city", type: "string", description: "可选默认城市名" }],
    example: [
      'root = Card("深圳 · 预警规则", null, [], null, null, [alerts])',
      'alerts = WeatherAlerts("深圳")',
    ].join("\n"),
  },
];

export const OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/";
export const OPEN_METEO_GEOCODING_URL = "https://geocoding-api.open-meteo.com/";

export const DEFAULT_COMPARE_CITIES = ["Shanghai", "Beijing", "Shenzhen", "Chengdu", "Hangzhou"];

export const PRESET_CITIES = [
  { city: "Shanghai", label: "上海", lat: 31.2304, lon: 121.4737, country: "中国" },
  { city: "Beijing", label: "北京", lat: 39.9042, lon: 116.4074, country: "中国" },
  { city: "Shenzhen", label: "深圳", lat: 22.5431, lon: 114.0579, country: "中国" },
  { city: "Chengdu", label: "成都", lat: 30.5728, lon: 104.0668, country: "中国" },
  { city: "Hangzhou", label: "杭州", lat: 30.2741, lon: 120.1551, country: "中国" },
  { city: "Guangzhou", label: "广州", lat: 23.1291, lon: 113.2644, country: "中国" },
  { city: "Wuhan", label: "武汉", lat: 30.5928, lon: 114.3055, country: "中国" },
  { city: "Nanjing", label: "南京", lat: 32.0603, lon: 118.7969, country: "中国" },
  { city: "Xian", label: "西安", lat: 34.3416, lon: 108.9398, country: "中国" },
  { city: "Chongqing", label: "重庆", lat: 29.563, lon: 106.5516, country: "中国" },
  { city: "Taipei", label: "台北", lat: 25.033, lon: 121.5654, country: "中国" },
  { city: "Hong Kong", label: "香港", lat: 22.3193, lon: 114.1694, country: "中国" },
  { city: "Tokyo", label: "东京", lat: 35.6762, lon: 139.6503, country: "日本" },
  { city: "Singapore", label: "新加坡", lat: 1.3521, lon: 103.8198, country: "新加坡" },
  { city: "London", label: "伦敦", lat: 51.5072, lon: -0.1276, country: "英国" },
  { city: "New York", label: "纽约", lat: 40.7128, lon: -74.006, country: "美国" },
  { city: "San Francisco", label: "旧金山", lat: 37.7749, lon: -122.4194, country: "美国" },
];

export type City = (typeof PRESET_CITIES)[number];
export interface Hour {
  time: string;
  hour: string;
  isNow: boolean;
  isDay: boolean;
  tempC: number | null;
  rainPct: number | null;
  weatherCode: number | null;
  condition?: string;
  precipitationMm?: number | null;
  windKmh?: number | null;
}
export interface Day {
  date: string;
  weekday: string;
  lowC: number | null;
  highC: number | null;
  weatherCode: number | null;
  rainPct: number | null;
  sunrise: string;
  sunset: string;
  condition: string;
  uvMax: number | null;
  windMaxKmh: number | null;
}
export interface WeatherWidget {
  city: string;
  label: string;
  country: string;
  lat?: number;
  lon?: number;
  tempC: number | null;
  apparentTempC: number | null;
  humidity: number | null;
  precipitationMm: number;
  rainPct: number | null;
  pressureHpa: number | null;
  windKmh: number | null;
  windDirectionDeg: number | null;
  weatherCode: number | null;
  condition: string;
  isDay: boolean;
  observedAt: string;
  lowC: number | null;
  highC: number | null;
  uvMax: number | null;
  sunrise: string;
  sunset: string;
  hourly: Hour[];
  daily: Day[];
  source: string;
}
export type ForecastRow = Omit<Day, "weekday" | "weatherCode"> & {
  cityRef: string;
  city: string;
  id: number;
  type: "WeatherDay";
};
export type Metric = "tempC" | "apparentTempC" | "rainPct" | "humidity" | "windKmh";
export type Comparison = { city: string; value: number; condition: string };
export type Thresholds = {
  city: string;
  minTempC: number;
  maxTempC: number;
  rainThresholdPct: number;
};
export type AlertRule = Thresholds & {
  type: "WeatherAlert";
  id: number;
  label: string;
  updatedAt: string;
};
export type EvaluatedAlert = AlertRule & {
  triggered: boolean;
  status: string;
  summary: string;
  latestTempC: number | null;
  latestRainPct: number | null;
};
export type AlertPreview = {
  previewToken: string;
  preimageHash: string;
  records: { field: string; before: number | null; after: number; targetUri: string }[];
};
export type CityWeather = {
  type: "CityWeather";
  id: string;
  城市: string;
  温度: string;
  体感温度: string;
  天气: string;
  湿度: string;
  风速: string;
  降水量: string;
  气压: string;
  今日温差: string;
  降水概率: string;
  日出日落: string;
  观测时间: string;
  坐标: string;
  数据源: string;
  hourly?: {
    timezone: string;
    requestedHours: number;
    time: string[];
    isDay: number[];
  } & Record<
    "tempC" | "rainPct" | "weatherCode" | "precipitationMm" | "windKmh",
    (number | null)[]
  >;
};

export interface WeatherCalls {
  [OP_CURRENT]: { input: { city: string; hours?: number }; output: CityWeather };
  [OP_FORECAST]: { input: { city?: string; days?: number }; output: { records: ForecastRow[] } };
  [OP_COMPARE]: {
    input: { metric?: Metric; cities?: string[] };
    output: { records: Comparison[] };
  };
  [OP_ALERTS]: { input: { city?: string }; output: { records: EvaluatedAlert[] } };
  [OP_PREVIEW_ALERT]: { input: Thresholds; output: AlertPreview };
  [OP_SET_ALERT]: {
    input: Thresholds & { previewToken: string; simulateUnknown?: boolean };
    output: AlertRule;
  };
  [OP_DELETE_ALERT]: { input: { city: string }; output: { deleted: string } };
}
