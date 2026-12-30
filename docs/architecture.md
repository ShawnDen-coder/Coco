# 架构与边界

Coco 只有一个 Electron 应用。生产版从 `coco://app/index.html` 加载 React 界面，不启动 HTTP API。开发时 Vite 仅在本机提供界面资源。

## 从窗口到 Pi

- `apps/desktop/main` 管理窗口、单实例锁、系统凭证和应用资源。主进程校验发送窗口、主框架与页面地址，再分发 MessagePort。
- `apps/desktop/preload` 只暴露窗口控制、目录选择等受限能力。Renderer 启用沙箱和上下文隔离，不启用 Node 集成。
- `apps/desktop/renderer` 通过 oRPC 调用本地运行时。刷新窗口会重新建立端口，不会重启 Pi。事件按 `seq` 排序；`serverEpoch` 标记运行时世代。加载快照期间的增量事件会先缓冲，出现缺口时重新同步。
- `apps/desktop/runtime` 在 Electron Utility Process 中绑定端口和路由。`packages/runtime` 管理 Pi 会话、SQLite、审批、审计、ChangeSet、插件和调度，不依赖 Electron。退出应用时停止调度、释放会话、关闭数据库并释放目录锁。

## 插件与 OpenUI

只安装可信插件。进程分离用于保持窗口响应，不能隔离恶意插件。内置目录和系统选择器授权的本地目录可以安装插件。`server.js` 和 `web.js` 是兼容原有插件清单的入口名，分别在运行时和界面中执行。插件资源地址带校验和，协议只允许访问核验过的界面资源。

`packages/openui-catalog` 定义共享组件签名与示例。Pi 流和 JSONL 保留原始文本。界面通过 `splitter.ts`、`BlockRegistry.tsx` 渲染内容，操作经 `renderer/lib/actions.ts` 分发。

## 依赖检查

运行 `pnpm check:boundaries`。Renderer 只允许从 `@coco/runtime/rpc` 导入类型，不能导入 Node、Pi、Electron 或运行时实现。共享包不得反向引用应用。业务内核不依赖传输层或具体连接器。
