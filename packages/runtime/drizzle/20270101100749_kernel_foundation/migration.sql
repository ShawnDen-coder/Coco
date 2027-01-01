CREATE TABLE `server_state` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session_meta` (
	`session_id` text PRIMARY KEY,
	`owner_actor_id` text,
	`entity_uri` text,
	`archived` integer DEFAULT false NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`unread` integer DEFAULT false NOT NULL,
	`group_id` text,
	`in_flight_turn_json` text,
	`last_turn_failure_json` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`audit_id` text PRIMARY KEY,
	`ts` text NOT NULL,
	`actor_id` text NOT NULL,
	`owner_actor_id` text,
	`grant_id` text,
	`action` text NOT NULL,
	`target_uri` text,
	`outcome` text NOT NULL,
	`detail_json` text
);
--> statement-breakpoint
CREATE INDEX `idx_session_meta_entity` ON `session_meta` (`entity_uri`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_ts` ON `audit_logs` ("ts" desc);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_actor` ON `audit_logs` (`actor_id`,"ts" desc);