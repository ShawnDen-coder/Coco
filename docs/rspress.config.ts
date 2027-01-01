import { resolve } from "node:path";
import { defineConfig } from "@rspress/core";
import { base, languages, localizedNav, localizedSidebar, repository } from "./pages.mjs";

const labels: Record<string, string> = {
  zh: "简体中文",
  en: "English",
};

export default defineConfig({
  root: resolve(import.meta.dirname),
  outDir: resolve(import.meta.dirname, "dist"),
  base,
  themeDir: resolve(import.meta.dirname, "theme"),
  siteOrigin: "https://shawnden-coder.github.io",
  lang: "zh",
  route: {
    localeRedirect: "never",
    exclude: [
      "dist/**",
      "public/**",
      "theme/**",
      "pages.mjs",
      "check-build.mjs",
      "rspress.config.ts",
      "agent-cli-contract.md",
      "research/**",
      "rfc/**",
    ],
  },
  title: "Coco",
  description: "在 Coco 桌面端连接模型、查询数据和核对操作。了解插件开发、资源协议与执行治理。",
  icon: "/coco-icon.png",
  logo: {
    light: "/coco-logo.svg",
    dark: "/coco-logo.svg",
  },
  locales: [
    { lang: "zh", label: labels.zh },
    {
      lang: "en",
      label: labels.en,
      description:
        "Connect a model, query data and review actions in Coco. Build plugins and trace resource changes through the desktop runtime.",
    },
  ],
  themeConfig: {
    socialLinks: [{ icon: "github", mode: "link", content: repository }],
    enableContentAnimation: false,
    locales: languages.map((lang) => ({
      lang,
      label: labels[lang] ?? lang,
      nav: localizedNav(lang),
      sidebar: {
        [lang === "zh" ? "/" : "/en/"]: localizedSidebar(lang),
      },
    })),
  },
});
