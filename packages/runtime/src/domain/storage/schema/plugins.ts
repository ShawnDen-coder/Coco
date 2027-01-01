import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ExtensionScope, ExtensionStatus } from "../../../types/primitives.js";

export const extensionRevisions = sqliteTable(
  "extension_revisions",
  {
    extensionId: text("extension_id").notNull(),
    version: integer("version").notNull(),
    status: text("status").$type<ExtensionStatus>().notNull(),
    scope: text("scope").$type<ExtensionScope>().notNull(),
    ownerActorId: text("owner_actor_id").notNull(),
    manifestJson: text("manifest_json").notNull(),
    checksum: text("checksum").notNull(),
    validationErrorsJson: text("validation_errors_json"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.extensionId, table.version] })],
);

export const pluginConnections = sqliteTable("plugin_connections", {
  owner: text("owner").notNull().primaryKey(),
  settings: text("settings").notNull(),
  encryptedSecret: text("encrypted_secret").notNull(),
});
