# 草稿、审批与恢复

一条事项的截止日期原本是 12 日。用户改成 14 日，请 AI 建议一个日期，随后自己又改成 17 日。AI 返回 16 日。**要保留 17 日，标出冲突，不覆盖，也不提交。**

这是资源工作区的离线示例。用浏览器打开仓库中的 [docs/rfc/examples/0007-review.html](https://github.com/ShawnDen-coder/Coco/blob/master/docs/rfc/examples/0007-review.html) 本地文件，手动走一遍。原型模拟建议，不连接模型或外部站点。下面的接口由 Runtime 实现，桌面版尚未串起这套交互。

## 先核对对象，再开始编辑

以下代码要求提供方已声明 `reschedule` 动作，如 `dynamic()` 测试夹具。仅有只读声明时不能编辑。从[一次资源查询](/resources)返回的 `page` 中取用户实际选中的行。宿主用 `dataRef` 和 `pageRef` 打开工作区；拿不到 `rowRef` 的行只作展示。不要把表格索引、标题或复制来的业务 ID 当作授权。

```ts
if (!page.pageRef || !selectedRow.rowRef) throw new Error("Unbound row");
const state = await resources.open({
  sessionId,
  dataRef: page.dataRef,
  pageRef: page.pageRef,
});
const work = { sessionId, workspaceRef: state.workspaceRef };
const rowRef = selectedRow.rowRef;
const current = state.rows.find((row) => row.rowRef === rowRef);
if (!current || state.frozen) throw new Error("Row unavailable");
await resources.edit({
  ...work,
  rowRef,
  actionKey: "reschedule",
  input: { dueDate: "2027-06-14" },
  expectedRevision: current.revision,
});
```

`edit`、`undo`、`redo` 只影响工作草稿。`edit` 和 `preview` 使用界面最后读到的行修订号，`undo` 和 `redo` 使用工作区修订号；收到 `STALE_DRAFT` 后重新 `read` 并展示差异，不要换上最新修订号自动重放用户输入。`handoff` 只允许指定视图一次性接收所选行，不能扩大范围。

## 建议回来时怎么比较

`requestProposal` 固定发起时的草稿，只返回获准共享的字段和临时目标。调用方负责取得候选，再用 `receiveProposal` 交回原提案 ID、修订号与建议。收到候选不代表用户同意。

| 发起时 | 当前草稿 | 建议          | 处理                                   |
| ------ | -------- | ------------- | -------------------------------------- |
| 14 日  | 14 日    | 16 日         | 可供采纳。                             |
| 14 日  | 17 日    | 16 日         | 双方改成不同值，提示冲突，保留 17 日。 |
| 14 日  | 17 日    | 14 日或 17 日 | 没有新变化，跳过。                     |

另一条无冲突的建议仍可单独采纳。`review` 重新比较，`accept` 只接收用户选中的建议项和对应修订号。一次采纳作为一个撤销单元。若值改走又改回，旧审阅也会因修订号不符失效。

## 从预览到单条写入

![需要审批的成功路径。虚线表示可选的提案步骤。预览检查来源但不写入；批准后再次核验，才向适配器派发一次写入。](./diagrams/review.svg)

1. **预览**。用户选择保留 17 日。`resources.preview` 根据当前草稿修订号核对来源、远端原值和字段规则。预览比较的是外部的 **12 日 → 17 日**，不是 AI 发起时的 14 日。预览最长有效 5 分钟。
2. **提交**。确认差异后，调用 `resources.submit({ sessionId, previewRef })`。服务端绑定了目标和参数，客户端不再传补丁。相同预览重复提交只找回已登记的动作。
3. **审批**。若返回 `needs_approval`，由有权审批的人通过 `approval.resolve` 作出决定。批准后调用 `resources.resume({ sessionId, actionId, approvalId })`；不能用另一条操作的批准替换它。高风险工具的超时审批不会放行。
4. **派发**。Runtime 预留目标，登记 ChangeSet，在最后一次预演后再次检查原值、身份、权限和动作依赖。字段标签翻译不阻断提交；日期变成文本、目标移到另一范围或原值已变则不能沿用预览。

如果上游不支持条件写，最后一次检查和外部写入之间仍可能有竞争。单条提交不保证多条记录一起成功，也不提供跨系统回滚。

## 回执迟到，或者根本没回来

用户确认 17 日后，在请求途中又改到 19 日。成功回执将已确认的基线推进到 17 日，保留草稿 19 日；撤销这次后续编辑才回到 17 日。操作状态、视图刷新通知和下一轮模型可见的摘要分别处理，不改写旧快照。

| 状态                         | 恢复动作                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `in_flight`                  | 写入已在途，用 `resources.status` 查原动作，不另发一次。                                                          |
| `conflict` 或 `frozen: true` | 重读来源并重新预览。冻结的草稿只能在仍有读权时比较，不能继续编辑。                                                |
| `applied` 但详情读取失败     | 用 `resources.refresh` 重新读取，不重新写入。                                                                     |
| `unknown`                    | 外部系统可能已经写入。保留目标占用，禁止自动重试。由授权人员核对操作证据，再通过 `changeset.settleUnknown` 结算。 |

远端日期恰好是 17 日，不能单独证明是这一次写入成功。换会话也不能绕过未知结果。重启后执行证据仍存，内存草稿、提案和未完成的工作区授权不能当作可恢复会话。见[验证方法](/verification)。
