import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./renderer", import.meta.url)),
      "@openuidev/devtools-browser": fileURLToPath(
        new URL("./node_modules/@openuidev/devtools/dist/devtools.browser.js", import.meta.url),
      ),
    },
  },
  server: {
    host: "127.0.0.1",
    // Local Vite bootstrap + verified plugin assets only. Remote devtools intercept
    // Escape before the renderer can dismiss settings and native app dialogs.
    headers: { "Content-Security-Policy": "script-src 'self' coco://app 'unsafe-inline'" },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react-vendor", test: /[\\/]node_modules[\\/](react|react-dom)[\\/]/ },
            {
              name: "markdown-vendor",
              test: /[\\/]node_modules[\\/](react-markdown|remark-|unified|mdast-|micromark|hast-)/,
            },
            { name: "openui-vendor", test: /[\\/]node_modules[\\/]@openuidev[\\/]/ },
          ],
        },
      },
    },
  },
});
