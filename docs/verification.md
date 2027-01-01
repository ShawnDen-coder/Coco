# 测试与形式化验证

先确定要验证的行为。**能打包不代表能安装，模拟调用通过也不代表真实站点允许写入。** 修改文档只需先检查站点；改到执行逻辑时，还要检查失败路径和重复请求。

## 从改动选择检查

| 改动       | 先运行                                      | 看什么结果                                                                          |
| ---------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| 文档与导航 | `pnpm docs:check`、`pnpm docs:build`        | 双语标题、代码围栏和表格结构一致，页面与静态资源在 `/Coco/` 下可达。                |
| 包和导入   | `pnpm check:boundaries`                     | Renderer 不引入服务端实现，纯草稿不依赖数据库。                                     |
| 插件       | `pnpm plugin:test`、`pnpm plugin:check:all` | 交付入口能加载，声明合法，非法输入被拒绝。                                          |
| 工具选择   | `pnpm eval:tools`                           | 离线用例选择预期能力，不代表线上模型命中率。                                        |
| 窗口与通信 | `pnpm build && pnpm smoke`                  | Playwright 打开真实 Electron 窗口，检查消息端口、事件、附件、插件资源、重载和退出。 |

提交前从[配置好的仓库](/development)根目录运行：

```sh
pnpm check
pnpm check:boundaries
pnpm docs:check
pnpm typecheck
pnpm test
pnpm build
pnpm plugin:check:all
pnpm plugin:test
pnpm smoke
```

用 `pnpm test:coverage` 分别查看 Vitest 对宿主源码的覆盖率，以及 Node 测试对已加载插件分发文件的覆盖率。两者统计范围不同，不要相加。报告不计入桌面冒烟测试或真实服务调用。

无显示器的 Linux 环境用 `xvfb-run -a pnpm smoke`。Windows 可进一步运行 `pnpm package`，再用 `pnpm test:e2e release/win-unpacked/Coco.exe` 检查解包版和设置。冒烟测试使用临时数据目录，Windows 的凭据与 CLI 测试使用假密钥和模拟命令，不访问真实模型或业务站点。

## 重放资源工作区的边界案例

```sh
pnpm plugin:build
pnpm exec vitest run resource-draft.test.ts resource-workspace.test.ts resource-schema.test.ts
pnpm exec vitest run resource-context.test.ts shotgrid-resource.test.ts
```

- **草稿和工作区**：检查冲突不能覆盖用户输入、采纳可以撤销、迟到回执保留后续编辑、结果未知不重发。用[日期示例](/execution)理解预期状态。
- **动态字段**：中性测试插件在三个时机引入 13 种变化。39 种组合中，12 种无关变化应各派发一次，27 种不兼容或缺少证据的变化不能派发。
- **模型请求**：真实 Pi 会话配合模拟传输，比较小目录和大目录的请求正文，并检验受限字段没有外泄。它没有测量线上推理质量、Token 或账单。
- **ShotGrid**：`shotgrid-provider.test.ts` 通过正式提供方、Runtime 和 RPC 重放 `project-shapes.json`。夹具只保留只读采样的标准字段类型、值形态、样本条数及是否回读详情，不含原始记录。`project-cli.mjs` 合成所有值；桌面冒烟也使用模拟 CLI，默认不联网。另有独立的 SDK 适配测试。把 `COCO_SG_SDK_FIXTURES` 设为 [公开 SDK](https://github.com/ShawnDen-coder/shotgrid-js-sdk) 的 `verification/fixtures/shotgrid` 绝对路径，可重放脱敏样本。测试专用适配器经模拟 CLI 核对范围、类型、关系和详情，不证明真实站点授权或动态写入。正式插件的普通操作另见 `shotgrid-integration.test.ts`。

## 六个形式化模型覆盖什么

[TLA+ 和 Lean 规范](https://github.com/ShawnDen-coder/Coco/tree/master/verification) 描述抽象状态与不变量。TLC 在配置的有限状态空间里搜索反例，Lean 检查模型中的定理。两者都不直接证明整个 TypeScript 实现。

| 模型                 | 重点性质                                                             | 单独运行                          |
| -------------------- | -------------------------------------------------------------------- | --------------------------------- |
| `EventStream`        | 清缓冲区后序号仍递增，缓冲有界，缺口触发重同步，拒绝重复事件。       | `pnpm formal:stream`              |
| `Approval`           | 只有批准才放行，拒绝和超时阻断执行，重复结算不重新打开。             | `pnpm formal:approval`            |
| `PersistentApproval` | 审批绑定范围和参数摘要，原值漂移后旧批准失效。                       | `pnpm formal:persistent-approval` |
| `ChangeSet`          | 写入前登记，结果未知时阻断依赖步骤，禁止盲目重试。                   | `pnpm formal:changeset`           |
| `SchedulerLease`     | 一个时隙最多入队一次，接管递增令牌，旧令牌不能结算。                 | `pnpm formal:scheduler-lease`     |
| `PluginLifecycle`    | 校验、策略和开关共同决定激活，撤销不留部分注册，阻止跨插件越权调用。 | `pnpm formal:plugin-lifecycle`    |

本机需要 Java 21 或更新版本、TLC `tla2tools.jar` v1.7.4 和 `verification/lean/lean-toolchain` 锁定的 Lean 4。将 JAR 放入 `~/.cache/coco-verify/` 或设置 `TLC_JAR` 指向文件。`pnpm formal` 依次执行六个模型，脚本检查 JAR 的 SHA-256。

## 哪些检查会触发发布

- `ci.yml` 在拉取请求和推送 `master` 时检查提交、构建、插件与桌面。`formal.yml` 在拉取请求和非主分支推送时独立运行，主分支由 CI 串联。
- `docs.yml` 单独构建站点。推送到 `master` 后才部署到 GitHub Pages。本地预览不会发布。
- `release.yml` 在主分支 CI 成功后按 Conventional Commits 计算版本，更新 `apps/desktop/package.json` 和 `CHANGELOG.md`，构建各平台安装包与校验清单。手动触发且不填 `tag` 时只预览。具体条件见[工作流](https://github.com/ShawnDen-coder/Coco/tree/master/.github/workflows)。
