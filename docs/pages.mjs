export const base = "/Coco/";
export const repository = "https://github.com/ShawnDen-coder/Coco";
export const languages = ["zh", "en"];

const pageEntries = [
  { key: "index", zhTitle: "首页", enTitle: "Overview" },
  { key: "architecture", zhTitle: "架构与边界", enTitle: "Architecture" },
  { key: "providers", zhTitle: "多 Provider 与订阅", enTitle: "Providers & Subscriptions" },
  { key: "deployment", zhTitle: "部署与配置", enTitle: "Deployment & Config" },
  { key: "verification", zhTitle: "测试与形式化验证", enTitle: "Verification" },
];

export function localizedPages(lang) {
  const prefix = lang === "zh" ? "" : "/en";
  return pageEntries.map((entry) => ({
    key: entry.key,
    text: lang === "zh" ? entry.zhTitle : entry.enTitle,
    route: entry.key === "index" ? `${prefix}/` : `${prefix}/${entry.key}`,
  }));
}

export function localizedNav(lang) {
  const pages = localizedPages(lang);
  return [
    { text: pages[1].text, link: pages[1].route },
    { text: pages[2].text, link: pages[2].route },
    { text: pages[3].text, link: pages[3].route },
    { text: pages[4].text, link: pages[4].route },
  ];
}

export function localizedSidebar(lang) {
  const pages = localizedPages(lang);
  return [
    {
      text: lang === "zh" ? "指南" : "Guide",
      items: pages.map((page) => ({ text: page.text, link: page.route })),
    },
  ];
}
