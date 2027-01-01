import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      extension: [".js", ".ts", ".tsx", ".cts"],
      include: [
        "packages/{runtime,app-protocol,openui-catalog}/src/**/*.ts",
        "packages/plugin-sdk/*.js",
        "apps/desktop/{main,preload,renderer,runtime,shared}/**/*.{ts,tsx,cts}",
      ],
      exclude: ["**/*.d.ts"],
      reporter: ["text-summary", "json-summary"],
    },
    projects: [
      {
        test: {
          name: "app-protocol",
          root: resolve(import.meta.dirname, "packages/app-protocol"),
          include: ["tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "runtime",
          root: resolve(import.meta.dirname, "packages/runtime"),
          include: ["tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: {
          alias: {
            "@": resolve(import.meta.dirname, "apps/desktop/renderer"),
          },
        },
        esbuild: { include: /\.[cm]?tsx?$/, exclude: /node_modules/ },
        test: {
          name: "desktop",
          root: resolve(import.meta.dirname, "apps/desktop"),
          include: ["tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: {
          alias: {
            "@": resolve(import.meta.dirname, "apps/desktop/renderer"),
          },
        },
        test: {
          name: "scripts",
          root: resolve(import.meta.dirname, "scripts"),
          include: ["*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
