import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const serverState = sqliteTable("server_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});
