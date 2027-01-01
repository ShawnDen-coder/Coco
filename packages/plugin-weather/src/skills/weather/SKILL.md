---

name: weather
description: 基于 Open-Meteo 的实时天气插件（无需 API Key），支持全球任意城市实时天气、未来 48 小时逐时降水和风速、7 日预报分页、多城市对比图与持久化预警阈值管理。
---

# Weather (Open-Meteo Live)

当用户询问天气、温度对比、降雨概率或天气预警时，优先调用 `studio.weather.*`：

1. **单城市实时与逐小时天气**：调用 `studio.weather.current`（支持中英文城市名或 `纬度,经度`）。问几点下雨、逐时温度、风速或降水时传 `hours`（1–48），例如 `{"city":"深圳","hours":48}`。在 `preview.hourly` 中按相同下标读取当地时间、气温、降水概率、降水量、风速和天气代码。只使用实际返回的时段；缺失值不表示零，降水概率不代表必然降雨。
2. **多日预报表格（支持 `dataRef` 分页）**：调用 `studio.weather.forecast`（传入 `city` 默认 7 日，省略则查 5 个主要城市未来 5 日，返回 `uiHint.view = "table"`）。
3. **跨城市实时对比图**：调用 `studio.weather.compare`（支持 `cities` 数组与 `metric`: `tempC | apparentTempC | rainPct | humidity | windKmh`，返回 `uiHint.view = "chart"`）。
4. **预警规则管理（持久化 + 实时评估）**：
   - 调用 `studio.weather.alerts` 列出全部规则并实时判定是否触发告警；
   - 用户希望自行维护规则时，提供已注册的管理天气预警链接，或在天气回答中加入 WeatherAlerts。不要因展示预警就提交变更。
   - 用户明确要求由代理修改时，新增/更新规则必须先调用 `studio.weather.preview_alert` 获取 Diff 与 `previewToken`，再通过 `cli_call` 调用 `studio.weather.set_alert`；
   - 删除规则调用 `studio.weather.delete_alert`；
   - 若网络请求失败会如实返回 `outcome: "rejected"` 与错误原因，**不要编造天气数据**。

实时天气回答使用同一次查询中的观测值。展示主卡时，正文优先补充湿度、降雨和出行建议，不要逐项重复卡片，也不要混用其他城市或时间的数据。

组件选型由宿主 OpenUI 目录自动注入（不依赖本 skill）；若未组合 OpenUI 部件，宿主仅降级渲染精简的实时天气主卡片（不含多日预报/指标/预警面板）。
