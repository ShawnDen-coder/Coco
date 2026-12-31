import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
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
