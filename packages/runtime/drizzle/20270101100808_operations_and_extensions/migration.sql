CREATE TABLE `data_snapshots` (
	`data_ref` text PRIMARY KEY,
	`session_id` text,
	`tool_call_id` text,
	`payload_path` text NOT NULL,
	`byte_size` integer NOT NULL,
	`row_count` integer,
	`preview_json` text,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `findings` (
	`finding_id` text PRIMARY KEY,
	`extension_id` text NOT NULL,
	`check_id` text NOT NULL,
	`entity_uri` text,
	`severity` text NOT NULL,
	`status` text NOT NULL,
	`summary` text NOT NULL,
	`dedupe_key` text NOT NULL UNIQUE,
	`job_run_id` text,
	`detail_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `approvals` (
	`approval_id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`requester_actor_id` text NOT NULL,
	`owner_actor_id` text,
	`target_scope` text NOT NULL,
	`session_id` text,
	`job_run_id` text,
	`changeset_id` text,
	`entity_uris_json` text NOT NULL,
	`risk_level` text NOT NULL,
	`canonical_args_hash` text NOT NULL,
	`preimage_hash` text,
	`diff_json` text NOT NULL,
	`required_role` text NOT NULL,
	`title` text,
	`message` text,
	`expires_at` text NOT NULL,
	`decided_by_actor_id` text,
	`decided_at` text,
	`decision_reason` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `standing_grants` (
	`grant_id` text PRIMARY KEY,
	`owner_actor_id` text NOT NULL,
	`allowed_operations_json` text NOT NULL,
	`allowed_scopes_json` text NOT NULL,
	`max_risk_level` text NOT NULL,
	`max_affected_rows` integer NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `changeset_steps` (
	`changeset_id` text NOT NULL,
	`step_id` text NOT NULL,
	`depends_on_json` text NOT NULL,
	`operation_id` text NOT NULL,
	`target_uri` text NOT NULL,
	`idempotency_key` text NOT NULL UNIQUE,
	`canonical_args_hash` text NOT NULL,
	`expected_preimage_hash` text,
	`before_json` text,
	`after_json` text,
	`outcome` text NOT NULL,
	`recovery_hint` text,
	`error_message` text,
	`updated_at` text NOT NULL,
	CONSTRAINT `changeset_steps_pk` PRIMARY KEY(`changeset_id`, `step_id`),
	CONSTRAINT `fk_changeset_steps_changeset_id_changesets_changeset_id_fk` FOREIGN KEY (`changeset_id`) REFERENCES `changesets`(`changeset_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `changesets` (
	`changeset_id` text PRIMARY KEY,
	`operation_id` text NOT NULL,
	`requester_actor_id` text NOT NULL,
	`owner_actor_id` text,
	`target_scope` text NOT NULL,
	`status` text NOT NULL,
	`preimage_hash` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ui_action_states` (
	`session_id` text NOT NULL,
	`action_id` text NOT NULL,
	`action_type` text NOT NULL,
	`status` text NOT NULL,
	`result_json` text,
	`updated_at` text NOT NULL,
	CONSTRAINT `ui_action_states_pk` PRIMARY KEY(`session_id`, `action_id`)
);
--> statement-breakpoint
CREATE TABLE `extension_revisions` (
	`extension_id` text NOT NULL,
	`version` integer NOT NULL,
	`status` text NOT NULL,
	`scope` text NOT NULL,
	`owner_actor_id` text NOT NULL,
	`manifest_json` text NOT NULL,
	`checksum` text NOT NULL,
	`validation_errors_json` text,
	`created_at` text NOT NULL,
	CONSTRAINT `extension_revisions_pk` PRIMARY KEY(`extension_id`, `version`)
);
--> statement-breakpoint
CREATE INDEX `idx_data_snapshots_expires` ON `data_snapshots` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_findings_status_sev` ON `findings` (`status`,`severity`,"updated_at" desc);--> statement-breakpoint
CREATE INDEX `idx_approvals_status_expires` ON `approvals` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_approvals_scope` ON `approvals` (`target_scope`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_changeset_steps_outcome` ON `changeset_steps` (`outcome`);