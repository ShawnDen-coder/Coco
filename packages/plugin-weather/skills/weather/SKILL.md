---

name: weather
description: 基于 Open-Meteo 的实时天气插件（无需 API Key），支持全球任意城市实时天气、7 日预报分页、多城市对比图与持久化预警阈值管理。
---

# Weather (Open-Meteo Live)

当用户询问天气、温度对比、降雨概率或天气预警时，优先调用 `studio.weather.*`：

1. **单城市实时天气**：调用 `studio.weather.current`（支持中英文城市名或 `纬度,经度`）。前端会自动在对话中渲染 iOS 风格天气小组件，**不要**再用 ` ```openui ` 的 `KvList` 重复包裹同一个 `dataRef`。
2. **多日预报表格（支持 `dataRef` 分页）**：调用 `studio.weather.forecast`（传入 `city` 默认 7 日，省略则查 5 个主要城市未来 5 日，返回 `uiHint.view = "table"`）。
3. **跨城市实时对比图**：调用 `studio.weather.compare`（支持 `cities` 数组与 `metric`: `tempC | apparentTempC | rainPct | humidity | windKmh`，返回 `uiHint.view = "chart"`）。
4. **预警规则管理（持久化 + 实时评估）**：
   - 调用 `studio.weather.alerts` 列出全部规则并实时判定是否触发告警；
   - 新增/更新规则必须先调用 `studio.weather.preview_alert` 获取 Diff 与 `previewToken`，再通过 `cli_call` 调用 `studio.weather.set_alert`；
   - 删除规则调用 `studio.weather.delete_alert`；
   - 若网络请求失败会如实返回 `outcome: "rejected"` 与错误原因，**不要编造天气数据**。

若需在未调用 `studio.weather.current` 时手动嵌入 iOS 风格天气小组件，可输出 ` ```weather-card ` JSON 块（例如 `{"city":"上海","tab":"current"}`）；组合其他交互卡片时，仅引用工具返回的 `dataRef` 与 `operationId`，不要重复手打整表行数据。
