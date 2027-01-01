import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type {
  ChangeSetStatus,
  ChangeSetStepOutcome,
  UiActionStatus,
} from "../../../types/primitives.js";

export const changesets = sqliteTable("changesets", {
  changesetId: text("changeset_id").primaryKey(),
  operationId: text("operation_id").notNull(),
  requesterActorId: text("requester_actor_id").notNull(),
  ownerActorId: text("owner_actor_id"),
  targetScope: text("target_scope").notNull(),
  status: text("status").$type<ChangeSetStatus>().notNull(),
  preimageHash: text("preimage_hash"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const changesetSteps = sqliteTable(
  "changeset_steps",
  {
    changesetId: text("changeset_id")
      .notNull()
      .references(() => changesets.changesetId, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    dependsOnJson: text("depends_on_json").notNull(),
    operationId: text("operation_id").notNull(),
    targetUri: text("target_uri").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    canonicalArgsHash: text("canonical_args_hash").notNull(),
    expectedPreimageHash: text("expected_preimage_hash"),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    outcome: text("outcome").$type<ChangeSetStepOutcome>().notNull(),
    recoveryHint: text("recovery_hint"),
    errorMessage: text("error_message"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.changesetId, table.stepId] }),
    index("idx_changeset_steps_outcome").on(table.outcome),
  ],
);

export const uiActionStates = sqliteTable(
  "ui_action_states",
  {
    sessionId: text("session_id").notNull(),
    actionId: text("action_id").notNull(),
    actionType: text("action_type").notNull(),
    cardId: text("card_id"),
    operationId: text("operation_id"),
    requestHash: text("request_hash"),
    changesetId: text("changeset_id"),
    approvalId: text("approval_id"),
    entityUrisJson: text("entity_uris_json"),
    expectedPreimageHash: text("expected_preimage_hash"),
    status: text("status").$type<UiActionStatus>().notNull(),
    resultJson: text("result_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.actionId] })],
);
