export const base = "/Coco/";
export const repository = "https://github.com/ShawnDen-coder/Coco";
export const languages = ["zh", "en"];

const sections = [
  {
    zh: "使用 Coco",
    en: "Using Coco",
    entry: "workflows",
    pages: [
      ["index", "概览", "Overview"],
      ["deployment", "安装与数据迁移", "Installation & data"],
      ["providers", "连接模型与管理密钥", "Models & keys"],
      ["workflows", "第一次查询与审批", "Queries & approvals"],
    ],
  },
  {
    zh: "开发插件",
    en: "Plugin development",
    entry: "plugins",
    pages: [
      ["plugins", "从操作到应用视图", "Operations & app views"],
      ["resources", "接入静态与动态资源", "Static & dynamic resources"],
    ],
  },
  {
    zh: "维护内核",
    en: "Internals",
    entry: "architecture",
    pages: [
      ["architecture", "系统架构与边界", "Architecture & boundaries"],
      ["execution", "草稿、审批与恢复", "Drafts, approvals & recovery"],
      ["development", "本地开发与打包", "Development & packaging"],
      ["verification", "测试与形式化验证", "Testing & formal verification"],
    ],
  },
];

function route(lang, key) {
  const prefix = lang === "zh" ? "" : "/en";
  return key === "index" ? `${prefix}/` : `${prefix}/${key}`;
}

export function localizedPages(lang) {
  return sections.flatMap(({ pages }) =>
    pages.map(([key, zh, en]) => ({
      key,
      text: lang === "zh" ? zh : en,
      route: route(lang, key),
    })),
  );
}

export function localizedNav(lang) {
  return sections.map((section) => ({ text: section[lang], link: route(lang, section.entry) }));
}

export function localizedSidebar(lang) {
  return sections.map((section) => ({
    text: section[lang],
    items: section.pages.map(([key, zh, en]) => ({
      text: lang === "zh" ? zh : en,
      link: route(lang, key),
    })),
  }));
}
