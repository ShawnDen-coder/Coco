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
