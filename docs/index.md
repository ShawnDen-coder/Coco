---
pageType: home
hero:
  name: Coco
  text: 基于 Pi 的本地桌面助手
  tagline: 单个 Electron 应用承载本地运行时、审批门控、插件宿主与定时调度，无需独立 HTTP 服务。
  image:
    src: /coco-icon.png
    alt: Coco Logo
  actions:
    - theme: brand
      text: 下载客户端
      link: https://github.com/ShawnDen-coder/Coco/releases/latest
    - theme: alt
      text: 快速上手
      link: /deployment
    - theme: alt
      text: 架构与边界
      link: /architecture
features:
  - title: Pi 原生运行时
    details: 直接复用 @earendil-works/pi-coding-agent，运行在独立 Utility Process 中，不依赖 Electron 与 React。
  - title: 安全隔离基线
    details: Renderer 启用沙箱与上下文隔离，经 oRPC MessagePort 通信；密钥经 safeStorage 加密并从子进程环境剥离。
  - title: 可信插件与 OpenUI
    details: 支持双端插件与校验和资源协议，OpenUI 目录与 Renderer 保持契约同步，高危写入经审批与 ChangeSet 门控。
  - title: 形式化验证
    details: 6 套 TLA+ 与 Lean 4 模型覆盖事件流、审批幂等、持久化审批、ChangeSet、调度租约与插件生命周期。
---

## 第一次使用

1. 如需迁移旧数据，请在首次启动前阅读[安装与数据迁移](/deployment)。
2. 从 [GitHub Releases](https://github.com/ShawnDen-coder/Coco/releases/latest) 下载对应平台安装包，或运行解包目录中的 `Coco.exe`。
3. 打开设置，配置 [AI Provider 与密钥](/providers)，然后新建对话。

关闭最后一个窗口会退出应用并停止调度。无需部署服务、配置登录令牌或单独安装 Node.js。

## 开发者入口

- [架构与边界](/architecture)：进程职责、MessagePort 和插件模型。
- [测试与形式化验证](/verification)：本地门禁、CI 发布流程与 6 套形式化规范。
