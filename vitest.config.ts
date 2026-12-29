import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "server",
          root: resolve(import.meta.dirname, "apps/server"),
          include: ["tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: {
          alias: {
            "@": resolve(import.meta.dirname, "apps/web/src"),
          },
        },
        test: {
          name: "web",
          root: resolve(import.meta.dirname, "apps/web"),
          include: ["tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: {
          alias: {
            "@": resolve(import.meta.dirname, "apps/web/src"),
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
