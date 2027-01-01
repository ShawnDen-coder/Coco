---

name: shotgrid-cli
description: 使用 studio.shotgrid 插件检查站点字段，按项目查询、分页或分组统计，预览建单并审批单条记录的更新、软删除和恢复。
---

# ShotGrid 查询、统计与单条变更

不要把建单写死为某一种实体（如 `Ticket` 或 `Task`）。`shotgrid` CLI 和 `studio.shotgrid` 插件支持站点上的**任意实体**（`Shot`、`Asset`、`Task`、`Ticket`、`Note` 及自定义实体）。

## 标准工作流

1. 优先使用当前可用的 ShotGrid 只读工具。找不到时用 `capability_search` 搜索操作，再用 `cli_inspect` 查看定义、`cli_call` 调用。下文的操作名都以 `studio.shotgrid.` 开头。不要通过 Bash 调用 CLI，连接由宿主管理，凭据只供插件在服务端使用。
2. 用 `cliStatus` 检查安装、契约和只读模式，`authStatus` 检查登录。缓存令牌不等于已远程验证。如需连接，引导用户在「设置 → 扩展 → ShotGrid」自行登录。不要索取、传递或输出凭据。
3. 先用 `entities` 和 `explain` 确定实体、字段、权限与候选值。查全部字段时传 `{"target":"Shot","projectId":101,"editable":false}`，查状态候选值用 `{"target":"Shot.sg_status_list","projectId":101}`。按 `nextOffset` 翻页。

## 查询与统计

- 先明确项目。示例中的 101 不是默认项目。项目名有歧义时先查 Project 再请用户确认。找不到记录时不要擅自去掉项目约束。
- `find` 示例：`{"entity":"Task","projectId":101,"fields":["content","sg_status_list"],"filters":[["sg_status_list","is","ip"]],"order":[{"field_name":"id","direction":"asc"}],"limit":25,"page":1}`。可用 `{"filter_operator":"any","filters":[...]}` 表达或条件；项目限制始终在外层取交集。读取已知单条记录用 `get`，回收站查询加 `retiredOnly:true`。
- `meta.sourcePage` 是站点分页，`hasMore:null` 表示未知，按需增加 page 并保留条件和排序。外层 `hasMore` 和 `dataRef` 只对应本页的本地快照。不要把预览行数或一页数量当作总数。
- 用户要看记录时，直接在当前回答里用 OpenUI 的 `DataTable` 展示最终 `find` 返回的真实 `dataRef`，按任务选择列并使用易懂的列名。不复制行、不展示中间查询、不要求用户重新输入项目、配置连接或打开其他页面。没有引用时不要编造。
- 仅当用户明确要实时浏览项目或翻阅未筛选的记录时，可使用已注册的项目表格链接 `coco://ui/plugins/studio.shotgrid/workbench?project=101&entity=Task`。替换为核实过的项目 ID 和实体。此入口不会继承筛选条件，不能冒充原查询结果。
- 统计用 `summarize`，例如 `{"entity":"Task","projectId":101,"summaryFields":[{"field":"id","type":"count"}],"grouping":[{"field":"sg_status_list"}]}`。

## 建单

核实实体类型和项目 ID 后，使用当前目录中的 ShotGridCreate 让用户打开建单表单。仅传公开业务候选值，不传凭据、令牌、确认状态或执行参数。组件不可用时说明无法打开表单，不要输出专用代码块或代为创建。

```openui
root = Card("新建记录", null, [], null, null, [entry])
entry = ShotGridCreate("Shot", 101, {code:"010_020", description:"示例说明"})
```

用户打开后核对字段、预览变更并确认。结果待核实时只能只读核实，不要重复提交。

## 更新、软删除与恢复

1. 仅在用户明确要求修改时，先核实站点、实体名、记录 ID 和变更字段。只支持单条记录。`update` 传 `entity`、`id`、`data`；增删多实体关联要显式指定 `multiEntityUpdateModes` 的 `add` 或 `remove`。`delete` 是移入回收站，`revive` 是恢复。
2. 仅预览时使用 `cli_preview`，不要调用写操作。执行需要宿主审批。只读、审批拒绝或目标变化时停止，不切换身份或绕过限制。
3. 结果为 `unknown` 或退出码 7 时**绝不重试**。先用 `get` 或 `find` 只读核实，软删除用 `retiredOnly:true`。未确认前不得声称成功。
