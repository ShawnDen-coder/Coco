import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/domain/storage/schema/index.ts",
  out: "./drizzle",
});
