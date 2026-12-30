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
  siteOrigin: "https://shawnden-coder.github.io",
  lang: "zh",
  route: {
    localeRedirect: "never",
    exclude: [
      "dist/**",
      "public/**",
      "pages.mjs",
      "check-build.mjs",
      "rspress.config.ts",
      "agent-cli-contract.md",
      "research/**",
      "rfc/**",
    ],
  },
  title: "Coco",
  description: "Coco 本地桌面助手：安装、模型配置、插件扩展与形式化验证。",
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
      description: "Documentation for Coco, a Pi-based personal desktop assistant.",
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
