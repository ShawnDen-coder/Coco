---

name: weather
description: 离线演示天气插件，用于在对话里检验 table/record/chart/diff/SchemaForm/RecoveryCard 全链路生成式 UI 交互性。
---

# Weather (GenUI Demo)

当用户询问天气、温度对比、天气预警，或希望演练生成式 UI 交互时，优先调用 `studio.weather.*`：

1. **多日预报表格（支持 `dataRef` 分页）**：调用 `studio.weather.forecast`（返回 `uiHint.view = "table"`）。
2. **单城市实时详情**：调用 `studio.weather.current`（传入 `city`，返回 `uiHint.view = "record"`）。
3. **跨城市对比图表**：调用 `studio.weather.compare`（`metric`: `tempC | rainPct | humidity | windKmh`，返回 `uiHint.view = "chart"`）。
4. **预警规则变更（两段式 + 可选演练 exit 7）**：
   - 先调用 `studio.weather.preview_alert` 获取服务端 Diff 与 `previewToken`；
   - 再通过 `cli_call` 调用 `studio.weather.set_alert`（会弹出持久化审批确认卡片）；
   - 若用户要求测试未知结果恢复卡片，可传入 `simulateUnknown: true`，收到 `outcome: "unknown"` 后只引导用户做只读核验（`studio.weather.alerts`），**绝不自动重试写入**。

若需组合多组件交互卡片，仅引用工具返回的 `dataRef` 与 `operationId`，不要重复手打整表行数据。
