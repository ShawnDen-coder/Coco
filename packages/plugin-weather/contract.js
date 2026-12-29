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
    description:
      "iOS 风格实时天气主视觉卡片（大字温度、昼夜天空渐变、天气图标、最高/最低温与体感）。当用户询问某城市当前天气、气温或冷暖时使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名，如 深圳 / Tokyo" },
      { name: "compact", type: "boolean", description: "是否紧凑高度（可选）" },
    ],
    example: [
      'root = Card("深圳 · 实时天气", null, [], null, null, [hero, hourly])',
      'hero = WeatherHero("深圳", false)',
      'hourly = WeatherHourly("深圳", 12)',
    ].join("\n"),
  },
  {
    name: "WeatherHourly",
    description:
      "未来 12–24 小时横向滚动预报条（时间、图标、降水概率、温度）。当用户询问逐时变化或接下来几点下雨时使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      { name: "hours", type: "number", description: "显示小时数，默认 12，最大 24" },
    ],
  },
  {
    name: "WeatherDaily",
    description:
      "多日天气预报列表，带整周对齐的渐变温度范围条与当前温度白点。当用户询问未来几天或本周天气时使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      { name: "days", type: "number", description: "显示天数，默认 7，范围 1–7" },
    ],
  },
  {
    name: "WeatherMetrics",
    description:
      "毛玻璃 Bento 天气指标磁贴（体感、湿度、风速风向、紫外线 UV 刻度、气压/降水、日出日落太阳弧线）。当用户询问风力、湿度、紫外线或日出日落时使用。",
    args: [
      { name: "city", type: "string", required: true, description: "城市名" },
      { name: "compact", type: "boolean", description: "true 为 2 列，false 为 3 列" },
    ],
  },
  {
    name: "WeatherAlerts",
    description:
      "天气预警规则交互面板（查看实时触发状态、预览 Diff、新增/删除阈值规则）。当用户询问或管理天气预警时使用。",
    args: [{ name: "city", type: "string", description: "可选默认城市名" }],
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
