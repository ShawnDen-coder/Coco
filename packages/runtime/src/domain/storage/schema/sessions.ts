import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const sessionMeta = sqliteTable(
  "session_meta",
  {
    sessionId: text("session_id").primaryKey(),
    ownerActorId: text("owner_actor_id"),
    entityUri: text("entity_uri"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    unread: integer("unread", { mode: "boolean" }).notNull().default(false),
    groupId: text("group_id"),
    pinnedHistoryId: text("pinned_history_id"),
    forkedFromSessionId: text("forked_from_session_id"),
    forkedFromMessageId: text("forked_from_message_id"),
    parentSessionId: text("parent_session_id"),
    placement: text("placement"),
    inFlightTurnJson: text("in_flight_turn_json"),
    lastTurnFailureJson: text("last_turn_failure_json"),
    lastTurnAttentionJson: text("last_turn_attention_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_session_meta_entity").on(table.entityUri)],
);

export const sessionContextReceipts = sqliteTable(
  "session_context_receipts",
  {
    receiptId: text("receipt_id").primaryKey(),
    sessionId: text("session_id").notNull(),
    actionId: text("action_id").notNull(),
    entityUri: text("entity_uri").notNull(),
    summary: text("summary").notNull(),
    outcome: text("outcome").notNull(),
    newPreimageHash: text("new_preimage_hash"),
    createdAt: text("created_at").notNull(),
    consumedAt: text("consumed_at"),
  },
  (table) => [
    index("idx_context_receipts_session").on(table.sessionId, table.consumedAt, table.createdAt),
  ],
);

export const workspaceFolders = sqliteTable("workspace_folders", {
  folderId: text("folder_id").primaryKey(),
  name: text("name").notNull(),
  path: text("path"),
  sortOrder: integer("sort_order").notNull().default(0),
  collapsed: integer("collapsed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
