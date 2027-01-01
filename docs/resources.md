# 接入静态与动态资源

**操作告诉 Coco 能做什么。资源描述一次查询中的记录、字段，以及哪些动作可以作用于这些记录。** 只要一个问候按钮，就停在[操作和视图](/plugins)。要让同一条记录能被重新查询、比较或提出修改建议，再声明资源。

本页面向插件与宿主开发者。示例使用当前源码的 `@coco/plugin-sdk/runtime` 和 `AppRouterClient.resources`。资源工作区有 RPC，桌面端尚无对应的通用编辑页。旧宿主会跳过带 `?.` 的可选声明，请检查目标版本。

## 字段由代码维护：声明静态资源

[Hello Notes](https://github.com/ShawnDen-coder/Coco/tree/master/examples/plugin-hello/src) 的 `OP_LIST_NOTES` 返回 `{ notes: [...] }`。下面是可以加在该插件 `declare(builder)` 中的示例，原示例没有自动注册这项资源。

```ts
builder.resource?.({
  version: 1,
  key: "note",
  label: "Notes",
  titleField: "text",
  fields: { text: { type: "text", label: "Note" } },
  queries: { list: { operationId: OP_LIST_NOTES, rowsKey: "notes" } },
});
```

`rowsKey` 指明哪一个自有属性是记录数组。直接返回数组时省略它。这里仅展示文本，没有绑定和详情查询，所以不能从行号推导编辑目标。宿主可用 `resources.list` 查静态声明，再用 `resources.query({ sessionId, operationId: OP_LIST_NOTES, params: {} })` 查询。

要绑定静态记录，需同时声明 `binding` 与同插件的只读 `queries.get`。插件提供稳定的字符串 ID、来源和实体类型；Runtime 核对详情。没有明确的 `actions`，已绑定的行也不能提交修改。

## 字段由管理员维护：声明动态提供方

如果管理员能新增实体、重命名列或改变字段类型，让插件在读取时转换原生 Schema。下面是声明片段，`activeSourceFor` 和 `readRecords` 需要由适配器实现。完整离线示例在 `packages/runtime/tests/resource-schema.test.ts` 的 `dynamic()`。

```ts
builder.resourceProvider?.({
  version: 1,
  key: "records",
  system: "items",
  source: (actor) => activeSourceFor(actor),
  read: readRecords,
  modelFields: { Item: ["title", "dueDate"] },
});
```

`source` 根据实际主体返回当前获准的 `connectionRef`、`connectionRevision` 和 `scope`。断开时返回 `null`。连接或授权改变时更新代次。不要在引用中放凭据，不要用模型传入的项目参数替代授权。

`read` 是私有只读 Operation。按 `ResourceRead.kind` 实现四种请求：

| 请求       | 适配器应返回                   | 关键检查                                                                         |
| ---------- | ------------------------------ | -------------------------------------------------------------------------------- |
| `discover` | `{ entities, complete: true }` | 只列当前范围内允许发现的实体，保留 API 名和稳定身份。                            |
| `describe` | `{ schema, complete: true }`   | 返回标题字段和获准读取的字段。先取完上游分页，不能把一页当作完整目录。           |
| `list`     | `{ rows, hasMore }`            | 按指定列、偏移和上限读取。未知是否还有下一页时返回 `null`。                      |
| `get`      | `{ row }`                      | 重新读取真实记录，核对 `type`、`scope` 和字符串 `id`。记录字段放在 `values` 中。 |

这些对象放在成功操作的 `data` 中。`identity` 表示稳定身份及语义代次，不能用显示名代替。纯翻译不改变身份，同名重建必须能区分。证据不足时保持只读。`cocoRecordId` 是宿主保留键。

## 从目录选两列

在 App View 中，插件可以用 `props.renderResources?.("project")` 挂载宿主的只读浏览器。第一个参数是本插件声明的提供方键，不是项目 ID。第二个可选参数 `ResourceTableOptions` 可提供范围选择和初始类型。`bindScope` 必须通过服务端核对范围。宿主从路由和当前会话确定归属；提供方仍须在服务端校验项目。旧宿主没有这个可选接口，插件应隐藏对应入口。参见 `packages/plugin-shotgrid/src/server/resources.ts` 和 `packages/plugin-shotgrid/src/web.tsx`。

下面是**宿主侧**调用片段。`resources` 来自受信 RPC 客户端，`sessionId` 来自当前会话。Web 插件不直接获得这套接口。先用 `resources.providers({ sessionId })` 获取已连接的提供方；示例使用离线夹具的名称。

```ts
const types = await resources.discover({
  sessionId,
  owner: "example.dynamic",
  provider: "records",
  query: "Item",
});
const item = types.matches.find((t) => t.key === "Item");
if (!item) throw new Error("Item not found on this page");
const schema = await resources.describe({
  sessionId,
  typeRef: item.typeRef,
  query: "dueDate",
  refresh: true,
});
const date = schema.matches.find((f) => f.key === "dueDate");
if (date?.field.type !== "date") throw new Error("Check the field mapping");
const result = await resources.query({
  sessionId,
  schemaRef: schema.schemaRef,
  fields: ["title", date.key],
});
const page = await resources.readPage({ sessionId, dataRef: result.dataRef });
```

- `typeRef` 定位当前范围下的实体，`schemaRef` 固定查询所依据的字段描述。它们有有效期，不能跨会话使用，也不能与旧查询的 `operationId + params` 混用。
- 目录每页最多 8 项。未找到时先看 `nextOffset`。查询默认向来源取 20 条，最多 100 条；宿主每次最多展示 20 条。`page.hasMore` 只描述本地快照，`result.sourceHasMore` 描述远端。
- 动态 `dataRef` 只走 `resources.readPage`，不要交给普通 `dataRef.getPage`。动态快照只保存在内存中，最多 1 MiB、15 分钟。刷新字段不会给旧结果补列。
- 遇到 `SCHEMA_CHANGED` 时重新检查映射并查询。`SCHEMA_UNAVAILABLE` 表示无法取得可信描述，不能退回全部项目或全部字段。

## 分开控制展示、模型和写入

例如，用户可以看见负责人，模型只需要标题和日期，改期操作只允许写日期。为这三个用途分别设限：

1. **用户**：只返回实际可读的字段。用 `ResourceField` 表达文本、日期、数字、布尔、枚举、时长、人员或引用。日期保留 `YYYY-MM-DD`；枚举值与标签分开。不要猜测时长单位。
2. **模型**：`modelFields` 给出静态上限，当前字段还必须有 `shareable: true`。提案另受 `proposalFields` 限制。不要再注册一个返回相同原始数据的普通工具，否则它有自己的外发路径。
3. **写入**：插件明确声明一个单记录动作。`accepts(schema)` 验证字段身份和类型，`inputs` 必须可写，`dependsOn` 覆盖全部输入及相关约束。只有 `writable: true` 不会生成更新动作。

离线测试从 202 列中只取标题和日期。字段描述缓存 30 秒，引用最长有效 5 分钟。新增一列后，需要刷新描述并重新查询才能使用它。原值相同但日期列改成文本时，原审批不能继续。下一步看[草稿、审批与恢复](/execution)。
