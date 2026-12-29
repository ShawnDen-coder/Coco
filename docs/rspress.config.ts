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
      "pages.mjs",
      "check-build.mjs",
      "rspress.config.ts",
      "agent-cli-contract.md",
      "research/**",
      "rfc/**",
    ],
  },
  title: "Coco",
  description: "基于 Pi 生态的极简自托管个人 Agent 文档。",
  locales: [
    { lang: "zh", label: labels.zh },
    {
      lang: "en",
      label: labels.en,
      description: "Documentation for Coco, a minimal Pi-first personal AI agent.",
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
