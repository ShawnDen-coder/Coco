CREATE TABLE `session_context_receipts` (
	`receipt_id` text PRIMARY KEY,
	`session_id` text NOT NULL,
	`action_id` text NOT NULL,
	`entity_uri` text NOT NULL,
	`summary` text NOT NULL,
	`outcome` text NOT NULL,
	`new_preimage_hash` text,
	`created_at` text NOT NULL,
	`consumed_at` text
);
--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `card_id` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `operation_id` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `request_hash` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `changeset_id` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `approval_id` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `entity_uris_json` text;--> statement-breakpoint
ALTER TABLE `ui_action_states` ADD `expected_preimage_hash` text;--> statement-breakpoint
CREATE INDEX `idx_context_receipts_session` ON `session_context_receipts` (`session_id`,`consumed_at`,`created_at`);