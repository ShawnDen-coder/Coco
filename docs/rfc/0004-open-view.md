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

两种入口都用宿主提供的「偏好设置」作为链接文字，不采用模型给出的任意标题。应用入口沿用正文字号，以蓝底、蓝字和箭头区别于普通网页链接，读屏名称为「打开偏好设置」。仅包含一个 `OpenView` 且没有副标题的旧卡片不再绘制外框。点击或按 Enter 后打开设置浮窗，不改变会话宽度。修改字号走设置自己的保存逻辑。按 Esc 后焦点回到原入口，滚动位置和草稿保留。围栏未闭合、该回答仍在生成或组件处于预览环境时不能打开。重绘和加载历史不产生操作；历史入口可以由用户重新点击。

## 内置功能怎么接入

功能模块声明自己的入口，桌面[组合入口](../../apps/desktop/renderer/lib/app-views.ts)把各模块的声明交给同一个注册表。例如，[设置模块](../../apps/desktop/renderer/settings/app-views.ts)用 `settingsView` 同时声明目标、显示标题、菜单路径及用途。为已有设置页增加入口只需在该模块补一条声明，不改协议、Runtime 或聊天分发器。全新模块自行提供 `BuiltinViewSpec<Host>` 列表并在桌面端组合；只有需要新宿主能力时才扩充传给 `open` 的对象。

- `path` 是稳定地址。内置路径至少两段，总长最多 192，每段以小写字母开头，只含小写字母、数字和短横线，最多 48 个字符。`plugins/` 整个命名空间保留给插件。内置入口不接受查询参数。
- `title` 是界面显示的标题，`open(host)` 是本地导航绑定，不能执行写入。两者都不作为可执行指令发送给模型。
- `hint` 只用于发现，提供菜单路径和适用场景，最多 128 个字符，限单行文字、数字、空格和常用分隔符。插件不能提供该字段。没有 `hint` 的旧客户端仍可上报路径。
- 解析成功只表示地址符合语法。宿主拒绝重复声明，点击时必须再次命中当前注册表。未注册的路径即使语法合法也不能打开。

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
        description: "查看项目排期、人员安排和每日任务。",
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

**让模型知道何时使用入口。** 在插件的 `builder.appView` 声明中填写可选的 `description`，无需改动桌面内置入口。用一句话说明用户能查看什么、何时使用；不要放入指令、链接、凭据或用户数据。`title` 仍然只用于本地显示，`description` 不进入 URI，也不传给视图组件。省略描述时，仍只上报路径与参数规则。

描述限单行，最多 128 个 UTF-16 代码单元，须包含字母、汉字或数字，可用空格和常见中英文标点。不支持控制符、换行、双向覆盖符、Markdown 或 HTML 标记。非法声明会被拒绝，不替换已注册的有效视图。宿主从插件路径提取来源，将描述作为不可信 JSON 数据单独提供给模型，与内置入口的 `hint` 和可用地址列表分开。停用插件后，后续请求不再上报该描述。

**注册和授权是两回事。** 宿主核对插件名称和版本后，按插件所有者生成路径。不能用 `id` 覆盖其他插件或设置页。侧栏注册不会自动产生对话入口。重复注册会中止激活并回滚。插件停用或热替换会移除旧视图；旧消息按当前注册表重新判断可用性。插件必须在自身业务边界校验身份、对象范围和写入权限，不应在挂载时自动提交操作。

## 地址和参数

内置设置地址不接受查询参数。Agent 按用户问题选择当前客户端列出的最具体目标：

- 字号、主题：`coco://ui/settings/preferences` → 设置 → 偏好设置。
- 模型供应商和连接：`coco://ui/settings/providers` → 设置 → AI Provider。
- Coco 的 MCP 服务：`coco://ui/settings/extensions/mcp` → 设置 → 扩展 → MCP 服务。插件列表加载后，宿主滚动到该区域并聚焦标题，不会自动添加服务。历史链接按原地址打开，不根据周围的文字猜测目标。

插件入口遵循以下规则：

- 插件路径为 `coco://ui/plugins/<插件名>/<视图 ID>`。视图 ID 以小写字母开头，只含小写字母、数字和短横线，最多 48 个字符。
- 一条链接最多 2048 个字符、8 个参数。参数名以小写字母开头，只含 ASCII 字母和数字，最多 32 个字符。参数类型为 `id`（1–128 个 ASCII 字母、数字、下划线或短横线）或 `date`（有效 `YYYY-MM-DD` 日期）。类型名后加 `?` 表示可选。参数键不可重复，不允许空值、未知参数、片段或百分号编码。
- 不要在 URI 中放凭证、用户正文、命令或回调地址。参数有格式限制，但这不能识别所有秘密。链接可能进入对话历史。无效、未注册或已失效的入口显示「此入口不可用」，不降级成外链、RPC 或给模型的消息。
- `coco://app` 仍由 Electron 主进程加载资源，HTTP(S) 外链仍走 `open_url`。`coco://ui` 只在应用内部处理，不注册系统协议，不允许远程网页进入聊天窗口。

## 错误契约与兼容性

- 读取不可信数据时，`parseAppLink` 失败返回 `null`，`matchesAppView` 和 `isAppViewRoute` 失败返回 `false`。语法正确但日期不存在、参数不匹配的地址也不能打开。
- 构造数据时，`AppProtocolError.code` 区分 `INVALID_VIEW`（插件声明）、`INVALID_ROUTE`（构造时路由不合法）与 `INVALID_PARAMS`（构造时参数不匹配）。参数和声明必须是普通数据对象；拒绝数组、访问器、非枚举属性、符号键和额外字段。旧的合法 V1 地址和显式展示方式保持不变。
- 重新打开相同目标、相同参数的侧栏会复用原组件。关闭后再次打开是新实例；前一实例的关闭回调无效。切换会话不会把已打开的插件界面带到新会话。

## 谁维护什么

1. [`@coco/app-protocol`](../../packages/app-protocol/src/index.ts) 无运行时依赖。`pluginViewRoute` 生成声明，`buildAppLink(route, params)` 按键排序生成地址。`parseAppLink` 只识别合法语法，`matchesAppView` 才检查当前声明与参数。不能把解析成功当作目标可用。
2. [Plugin SDK](../../packages/plugin-sdk/renderer.d.ts) 定义注册契约；[桌面注册表](../../apps/desktop/renderer/lib/app-views.ts) 绑定实际 React 组件。上限为 64 个入口，含内置项。桌面在发送、派发队列和提交交互时，通过可选的 `ClientCapabilities.appViews` 传递路径、参数规则，以及可选的内置入口提示或插件用途描述，不传组件、表单值或回调。Runtime 将可用入口加入当轮提示；提示快照不授予权限。
3. [Markdown](../../apps/desktop/renderer/renderers/BlockRegistry.tsx) 只为链接的 `href` 识别应用地址，不为图片或代码启用。OpenUI 的 `OpenView(uri)` 与 Markdown 使用同一按钮和 `local/open_view` 动作。[分发器](../../apps/desktop/renderer/lib/actions.ts) 在点击时重新校验，[宿主](../../apps/desktop/renderer/components/PluginViewHost.tsx) 挂载插件界面。后端原始流和 Pi 会话存储不变。

这是内部 workspace 新包和 SDK 扩展，未发布独立 npm 包。内置业务路径常量不再由协议包导出，应用内链接地址不变。既有插件无需修改。尚不支持 `description` 的旧宿主会拒绝多余字段，兼容这些版本时应省略该字段。使用新入口的插件若要兼容没有 `appView` 的旧宿主，可先检查 `typeof builder.appView === "function"`。外部实现 SDK 的声明收集器需提供新方法。旧客户端无法使用该入口，推荐保留可读菜单路径。外部 Web 应用、跨应用身份、异步结果和日历业务均未接入。

## 验证入口

- `pnpm test`：解析和构造、能力入参、目录一致性、重放与生成中禁用、插件回滚、过期地址拒绝。协议包使用固定种子的 `fast-check` 验证往返、Unicode 变异和混合类型输入；可运行 `pnpm exec vitest run --project app-protocol` 单独复查。
- `pnpm smoke`：临时 Pi 会话提供离线回答；真实 Electron 分别点击 Markdown 和 OpenUI，核对行内标签在深浅主题下的对比度、设置目标控件、浮窗前后的会话宽度和滚动位置、焦点、草稿、非法链接、未闭合卡片与重载。
- `pnpm test:plugin-dev`：临时插件分别从 Markdown 与 OpenUI 打开默认浮窗、侧栏和工作区，验证日期、关闭、重复打开、迟到回调、会话切换、热替换、停用、重新启用与移除。CI 的 Linux 检查会在 `pnpm build` 后通过 Xvfb 运行两组 Electron 用例。开发服务器限制远程脚本，避免外部调试脚本截获 Esc。

这些验证不依赖线上模型，不证明具体模型的链接生成准确率。
