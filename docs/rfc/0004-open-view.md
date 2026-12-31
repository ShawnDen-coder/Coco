# RFC 0004：从对话打开 Coco 界面

**状态：第一版已实现。** 用户点击后，Coco 打开已有界面。链接只描述目标，不执行写操作，不代表用户已确认，也不向 Agent 返回操作结果。设计参考 [Lody 深链接与宿主能力调研](../research/lody-links-and-web-admin.md)。

## 用户怎么用

用户问「在哪里调字号？」时，Agent 可以直接给出菜单路径和 Markdown 链接：

```markdown
你可以在设置 → [偏好设置](coco://ui/settings/preferences) 中调整字号。
```

首选正文中的行内链接，不要为导航单独生成卡片。如果已有 OpenUI 内容卡片，可以用同一个地址，二者选一：

```openui
root = Card("外观", null, [], null, null, [entry])
entry = OpenView("coco://ui/settings/preferences")
```

两种入口都用宿主提供的「偏好设置」作为链接文字，不采用模型给出的任意标题。入口沿用正文的字号和下划线，读屏名称为「打开偏好设置」。仅包含一个 `OpenView` 且没有副标题的旧卡片不再绘制外框。点击或按 Enter 后打开设置浮窗，不改变会话宽度。修改字号走设置自己的保存逻辑。按 Esc 后焦点回到原入口，滚动位置和草稿保留。围栏未闭合、该回答仍在生成或组件处于预览环境时不能打开。重绘和加载历史不产生操作；历史入口可以由用户重新点击。

## 插件怎么接入

在插件的 `webFacet.declare` 中显式注册。下面是示例插件 `example.tools`，不是内置的日历看板。`Calendar` 代表插件已有的 React 组件；页面可以直接复用它，不必让模型重建组件树。

```js
export const webFacet = {
  name: "example.tools",
  version: "1.0.0",
  declare(builder, { React }) {
    builder.appView(
      {
        id: "calendar",
        title: "日历",
        parameters: { day: "date", item: "id?" },
      },
      function CalendarView({ params, close }) {
        return React.createElement(Calendar, {
          initialDay: params.day,
          selectedId: params.item,
          onClose: close,
        });
      },
    );
  },
};
```

注册后，`[打开日历](coco://ui/plugins/example.tools/calendar?day=2024-02-29)` 默认用 `dialog`（模态浮窗）打开日历。需要并排或全宽呈现时，插件可以在注册时显式声明 `presentation: "panel"`（右侧栏）或 `presentation: "workspace"`（工作区，保留对话组件）。链接本身不接受展示参数。关闭按钮由宿主提供。插件也可以调用 `close()`，它只关闭发出该回调的那次打开请求。组件获得字符串参数，未提供的可选参数请按 `undefined` 处理。

**注册和授权是两回事。** 宿主核对插件名称和版本后，按插件所有者生成路径。不能用 `id` 覆盖其他插件或设置页。侧栏注册不会自动产生对话入口。重复注册会中止激活并回滚。插件停用或热替换会移除旧视图；旧消息按当前注册表重新判断可用性。插件必须在自身业务边界校验身份、对象范围和写入权限，不应在挂载时自动提交操作。

## 地址和参数

- 内置路径目前只有 `coco://ui/settings/preferences`，不接受查询参数。插件路径为 `coco://ui/plugins/<插件名>/<视图 ID>`。视图 ID 以小写字母开头，只含小写字母、数字和短横线，最多 48 个字符。
- 一条链接最多 2048 个字符、8 个参数。参数名以小写字母开头，只含 ASCII 字母和数字，最多 32 个字符。参数类型为 `id`（1–128 个 ASCII 字母、数字、下划线或短横线）或 `date`（有效 `YYYY-MM-DD` 日期）。类型名后加 `?` 表示可选。参数键不可重复，不允许空值、未知参数、片段或百分号编码。
- 不要在 URI 中放凭证、用户正文、命令或回调地址。参数有格式限制，但这不能识别所有秘密。链接可能进入对话历史。无效、未注册或已失效的入口显示「此入口不可用」，不降级成外链、RPC 或给模型的消息。
- `coco://app` 仍由 Electron 主进程加载资源，HTTP(S) 外链仍走 `open_url`。`coco://ui` 只在应用内部处理，不注册系统协议，不允许远程网页进入聊天窗口。

## 错误契约与兼容性

- 读取不可信数据时，`parseAppLink` 失败返回 `null`，`matchesAppView` 和 `isAppViewRoute` 失败返回 `false`。语法正确但日期不存在、参数不匹配的地址也不能打开。
- 构造数据时，`AppProtocolError.code` 区分 `INVALID_VIEW`（插件声明）、`INVALID_ROUTE`（构造时路由不合法）与 `INVALID_PARAMS`（构造时参数不匹配）。参数和声明必须是普通数据对象；拒绝数组、访问器、非枚举属性、符号键和额外字段。旧的合法 V1 地址和显式展示方式保持不变。
- 重新打开相同目标、相同参数的侧栏会复用原组件。关闭后再次打开是新实例；前一实例的关闭回调无效。切换会话不会把已打开的插件界面带到新会话。

## 谁维护什么

1. [`@coco/app-protocol`](../../packages/app-protocol/src/index.ts) 无运行时依赖。`pluginViewRoute` 生成声明，`buildAppLink(route, params)` 按键排序生成地址。`parseAppLink` 只识别合法语法，`matchesAppView` 才检查当前声明与参数。不能把解析成功当作目标可用。
2. [Plugin SDK](../../packages/plugin-sdk/renderer.d.ts) 定义注册契约；[桌面注册表](../../apps/desktop/renderer/lib/app-views.ts) 绑定实际 React 组件。上限为 64 个入口，含内置项。桌面在发送、派发队列和提交交互时，通过可选的 `ClientCapabilities.appViews` 传递路径和参数规则，不传组件、表单值或回调。Runtime 将可用入口加入当轮提示；提示快照不授予权限。
3. [Markdown](../../apps/desktop/renderer/renderers/BlockRegistry.tsx) 只为链接的 `href` 识别应用地址，不为图片或代码启用。OpenUI 的 `OpenView(uri)` 与 Markdown 使用同一按钮和 `local/open_view` 动作。[分发器](../../apps/desktop/renderer/lib/actions.ts) 在点击时重新校验，[宿主](../../apps/desktop/renderer/components/PluginViewHost.tsx) 挂载插件界面。后端原始流和 Pi 会话存储不变。

这是内部 workspace 新包和 SDK 扩展，未发布独立 npm 包。既有插件无需修改；使用新入口的插件若要兼容旧宿主，可先检查 `typeof builder.appView === "function"`。外部实现 SDK 的声明收集器需提供新方法。旧客户端无法使用该入口，推荐保留可读菜单路径。外部 Web 应用、跨应用身份、异步结果和日历业务均未接入。

## 验证入口

- `pnpm test`：解析和构造、能力入参、目录一致性、重放与生成中禁用、插件回滚、过期地址拒绝。协议包使用固定种子的 `fast-check` 验证往返、Unicode 变异和混合类型输入；可运行 `pnpm exec vitest run --project app-protocol` 单独复查。
- `pnpm smoke`：临时 Pi 会话提供离线回答；真实 Electron 分别点击 Markdown 和 OpenUI，核对正文排版、浮窗前后的会话宽度和滚动位置、焦点、草稿、非法链接、未闭合卡片与重载。
- `pnpm test:plugin-dev`：临时插件分别从 Markdown 与 OpenUI 打开默认浮窗、侧栏和工作区，验证日期、关闭、重复打开、迟到回调、会话切换、热替换、停用、重新启用与移除。CI 的 Linux 检查会在 `pnpm build` 后通过 Xvfb 运行两组 Electron 用例。开发服务器限制远程脚本，避免外部调试脚本截获 Esc。

这些验证不依赖线上模型，不证明具体模型的链接生成准确率。
