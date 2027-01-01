---
pageType: home
hero:
  name: Coco
  text: 用对话查数据，核对后再操作
  tagline: Coco 是一款桌面 AI 助手。查天气、查项目记录，直接在对话里查看明细。会话保存在本机，模型和外部服务按需联网。
  image:
    src: /coco-icon.png
    alt: Coco
  actions:
    - theme: brand
      text: 下载桌面端
      link: https://github.com/ShawnDen-coder/Coco/releases/latest
    - theme: alt
      text: 安装与迁移
      link: /deployment
    - theme: alt
      text: 看架构图
      link: /architecture
features:
  - title: 试一次只读查询
    details: 用天气预报检查模型与插件能否协作，再学会分辨一页结果和完整记录。
    link: /workflows
  - title: 开发一个插件
    details: 运行 Typed Hello 示例，从按钮追到实际操作，再决定是否需要声明资源。
    link: /plugins
  - title: 追踪一次修改
    details: 从 12 日改到 17 日。如果回执到达前又改成了 19 日，工作区该保留哪一天？
    link: /execution
---

## 从一句话开始

> 查一下杭州明天下午的逐小时降雨预报。列出时间和降雨概率，标明时区。

安装后先[连接模型](/providers)，再到「设置 → 扩展」启用 Weather。发送上面的问题，展开工具调用，核对地点、日期和数据来源。Weather 无需单独的天气密钥，模型服务仍可能计费。[查看完整示例](/workflows)。

## 哪些功能可以直接使用？

- **桌面端**：对话、附件、工具结果、应用视图和审批。安装包包含 Weather 与 ShotGrid；ShotGrid 另需 CLI 和站点授权。
- **开发接口**：[资源协议](/resources) 支持按列查询、草稿、提案和单条受控提交。v0.8.0 引入动态资源协议。当前源码支持在对话内展开只读的 ShotGrid 项目表格。
- **尚未接入桌面**：通用可编辑资源表格、跨视图共享草稿和自动生成资源提案。聊天中看到的结果表格不能直接当作可写工作区。

升级前先[备份数据](/deployment)。从源码运行请看[本地开发与打包](/development)。
