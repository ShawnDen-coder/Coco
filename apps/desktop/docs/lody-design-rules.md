# Lody 前端设计规范参考

本文档整理自开源项目 [LodyAI/Lody](https://github.com/LodyAI/Lody)（Apache-2.0）与 [LodyAI/lody-ios](https://github.com/LodyAI/lody-ios) 的公开工程规范，结合 Coco 的产品定位沉淀为本地设计参考，便于后续开发与 AI 协作保持一致的界面质感。

> 原始来源：
> - [`LodyAI/Lody` — `packages/components/AGENTS.md`](https://github.com/LodyAI/Lody/blob/main/packages/components/AGENTS.md)
> - [`LodyAI/Lody` — `packages/components/src/ui/AGENTS.md`](https://github.com/LodyAI/Lody/blob/main/packages/components/src/ui/AGENTS.md)
> - [`LodyAI/lody-ios` — `docs/rules/settings.md`](https://github.com/LodyAI/lody-ios/blob/main/docs/rules/settings.md)

---

## 1. 材质与层级契约（Material Contract）

Lody 的核心材质分工非常严格，避免“到处糊毛玻璃 / 卡片套卡片”：

- **Cards lift（卡片轻抬）**：同组记录**共享一张卡片**，内部用柔和的内缩细线（inset row hairlines）和 hover 填充区分，不要给每一行都套一个独立边框盒子。
- **Controls stand up（控件挺立）**：按钮、分段开关、选择器作为可交互控件轻微抬起，与底层画布拉开清晰层次。
- **Every value holder is one recessed well（统一凹槽输入框）**：输入框、搜索框、选择器值容器统一是**一个凹槽外壳**，内部放裸 `<input>` / `<textarea>`；焦点环（focus ring）只画在外层凹槽上，绝不出现内外双描边。
- **Floating surfaces own the material（浮层独享材质）**：弹窗、浮层菜单、悬浮输入栏等拥有浮动毛玻璃/背景材质；内部子组件保持透明，避免双重透明度叠加。
- **Disabled state once at owner（禁用态只降一次透明度）**：统一在控件 owner 上降到约 `45%` 透明度，不要同时在子图标、Spinner 或文字上再次叠加变暗。

## 2. 极简标注原则（Layout Carries Information）

- **让布局和间距承载信息，最小化文字标签**。
- 能省略的 section header、冗余副标题、只读徽章、自我解释提示框尽量全部省略。
- 分组之间通过留白拉出节奏（组内紧 `4px`，组间松 `24px`），克制使用分隔线。

## 3. 文本可选性规范（Text Selection）

- **UI 外壳默认不可选中**（`user-select: none`），避免点击按钮、拖拽、切换侧栏时误选界面文字，提供原生桌面 App 手感。
- **阅读表面显式开启可选**（标记 `data-text-selectable`），包括：对话正文、用户消息、思考过程、代码块、工具输出、审批预览等（不要只在局部写 `user-select: text`，应覆盖容器及其后代）。
- 表单输入元素（`input`、`textarea`、`[contenteditable="true"]`）始终可选。

## 4. 侧边栏设计规范（Sidebar）

- **顶部极致安静**：仅保留必要的折叠控制（无多余品牌标语或拥挤的工具按钮）。
- **高频导航区**：干净的「图标 + 文字」单行列表，不堆砌快捷键胶囊噪点。
- **分组与状态指示**：
  - 活跃会话支持置顶（pinned）、归档（archived）、分叉/关联，底部保留默认折叠的归档区（如 `已完成 5 >`）。
  - 会话行直接呈现简洁状态指示（运行中、待审批、未读），右侧对齐等宽相对时间（`tabular-nums`）。
- **底部栏极简**：左侧头像 + 名称/工作区，右侧仅放设置齿轮（及必要的登出/归档快捷图标），不把主题切换、Key 配置等低频控件挤在侧栏里。

## 5. 设置页结构规范（Settings）

桌面端标准双栏设置秩序：

- **左栏（轻量导航）**：
  - 顶部为账号/应用身份标识 + 无标题的「偏好设置」（Preferences）。
  - 按领域分组：`工作区`（如有）→ `Agent`（AI 提供方、MCP、角色、提示词、记忆等）→ `用量与统计`（如有）→ 无标题收尾（反馈 / 关于）。
- **右栏（通透开放、避免盒子套盒子）**：
  - 标题直接落在设置面板背景上，使用**开放式水平行布局**（左侧标签，右侧控件对齐），用留白和分组标题建立层级，避免在弹窗里再套一层层厚重卡片框。
  - **AI 提供方页**：展示简洁的提供方列表行（图标 + 名称 + 状态点 + 简洁元信息），凭证类字段只写不读（绝不在 DTO/缓存中回传密钥原文），配置与断开操作内敛清晰。
  - **侧边栏自定义**：作为「偏好设置 → 侧边栏」中的开关列表，直接用 Switch 控制各个可扩展入口/分组的显隐与顺序。

## 6. 交互与反馈原则（Interaction）

- **确认类弹窗“先关后写”**：用户确认后立即关闭弹窗，再执行异步写入；把 pending / optimistic 状态直接显示在受影响的**那一行**或控件上，仅禁用该控件防重复提交。
- **表单提交失败时保留用户输入**，通过错误提示告知原因并允许重试；不可逆操作（如删除）不做自动重试。
- **空态与加载克制**：优先用骨架/轻量文字反馈，避免全屏阻断 spinner。

## 7. 浮层与无障碍细节

- **对话框/菜单层级**：遮罩与弹窗共享同一 z 层级，通过 DOM 顺序自然叠放；弹窗内的下拉菜单挂载到弹窗容器内，避免被滚动锁或焦点陷阱拦截。
- **安全区与防贴边**：浮层菜单靠近视口边缘时保留安全内边距（collision padding），避免贴死屏幕边缘。
- **视觉语义色**：占位符、值、图标、提示一律使用统一语义 Token，不随手新增临时 alpha 或透明度工具类；支持 `prefers-reduced-transparency` 与 `prefers-reduced-motion`。
- **数字格式**：时间戳、耗时、计数统一使用 `tabular-nums`，紧凑单位遵循产品当前语言。

## 8. 在 Coco 中的补充约定

结合 [Cuvii《字体排版》](https://cuvii.dev/notes/zh/typography/) 与 [tutuMochi 设计原则](https://x.com/tutuMochi/status/2137183809544319305)：

- **色系**：纯净石墨中性色（无蓝紫赛博渐变），语义色仅用于审批（琥珀）、错误（柔和红）、已连接（柔和绿）。
- **排版**：按 [Coco 六级文字角色](../DESIGN.md#3-typography--reading-measure) 选择字号和行高。偏好设置是默认密度的基准，普通设置项和菜单使用 `text-subheadline`，选中不加粗。
- **移动端热区**：关键图标按钮在移动端维持 `40px–44px` 点击热区。
