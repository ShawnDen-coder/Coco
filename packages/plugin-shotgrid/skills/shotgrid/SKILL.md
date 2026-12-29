---

name: shotgrid-cli
description: 使用 studio.shotgrid 插件动态检查任意 ShotGrid 实体字段、查询记录，并输出可预览、可确认的生成式建单表单。
---

# ShotGrid 通用建单与查询规范

不要把建单写死为某一种实体（如 `Ticket` 或 `Task`）。`shotgrid` CLI 和 `studio.shotgrid` 插件支持站点上的**任意实体**（`Shot`、`Asset`、`Task`、`Ticket`、`Note` 及自定义实体）。

## 标准工作流

1. **优先使用内置的 `studio_shotgrid_*` 工具**：不要直接用 `bash` 执行 `shotgrid` 命令查站点（用户在「设置 → 扩展 → ShotGrid」填写的内存凭据不会注入 `bash`，只有插件工具能复用）。
2. **先确认登录状态**：调用 `studio_shotgrid_authStatus`。若未连接，提示用户在「设置 → 扩展 → ShotGrid」卡片里填写站点和凭据（脚本密钥 / 账号密码 / 会话令牌，仅驻留内存不落盘），或切换到已有本地档案。
3. **先查清真实实体和字段**：调用 `studio_shotgrid_entities`、`studio_shotgrid_explain`（传 `{ target: "Shot", projectId: 91, editable: true }` 或 `{ target: "Shot.sg_status_list", projectId: 91 }`）、`studio_shotgrid_find` 或 `studio_shotgrid_get`。
4. **输出生成式建单表单**：收集完信息后，直接在回复中输出一个 ` ```shotgrid-form ` 代码块（保持 JSON 合法），让用户在卡片里核对、修改、预览 diff 并点确认创建：

````markdown
```shotgrid-form
{
  "entity": "Shot",
  "projectId": 91,
  "defaults": {
    "code": "010_020",
    "description": "示例说明"
  }
}
```
````

5. **安全底线**：
   - 必须先经用户点「预览变更」（`-n --json`），再由用户显式点「确认创建」（`-y`）。
   - 如果写入遇到退出码 `7`（`WRITE_OUTCOME_UNKNOWN`），**绝不自动重试**，先用 `find` / `get` 只读核实记录是否已经存在。
