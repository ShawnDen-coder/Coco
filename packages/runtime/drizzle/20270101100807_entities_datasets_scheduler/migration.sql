CREATE TABLE `dataset_payloads` (
	`snapshot_id` text PRIMARY KEY,
	`rows_json` text NOT NULL,
	`byte_size` integer NOT NULL,
	CONSTRAINT `fk_dataset_payloads_snapshot_id_dataset_snapshots_snapshot_id_fk` FOREIGN KEY (`snapshot_id`) REFERENCES `dataset_snapshots`(`snapshot_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `dataset_snapshots` (
	`snapshot_id` text PRIMARY KEY,
	`dataset_id` text NOT NULL,
	`row_count` integer NOT NULL,
	`checksum` text NOT NULL,
	`status` text NOT NULL,
	`quality_report_json` text,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_dataset_snapshots_dataset_id_datasets_dataset_id_fk` FOREIGN KEY (`dataset_id`) REFERENCES `datasets`(`dataset_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `datasets` (
	`dataset_id` text PRIMARY KEY,
	`owner_extension_id` text,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`current_snapshot_id` text,
	`stale_after_ms` integer DEFAULT 3600000 NOT NULL,
	`last_synced_at` text,
	`last_sync_status` text DEFAULT 'never' NOT NULL,
	`last_error` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `entity_links` (
	`left_uri` text NOT NULL,
	`right_uri` text NOT NULL,
	`relation` text NOT NULL,
	`extension_id` text,
	`created_at` text NOT NULL,
	CONSTRAINT `entity_links_pk` PRIMARY KEY(`left_uri`, `right_uri`, `relation`)
);
--> statement-breakpoint
CREATE TABLE `sync_cursors` (
	`dataset_id` text NOT NULL,
	`source_system` text NOT NULL,
	`source_scope` text NOT NULL,
	`cursor_value` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `sync_cursors_pk` PRIMARY KEY(`dataset_id`, `source_system`, `source_scope`),
	CONSTRAINT `fk_sync_cursors_dataset_id_datasets_dataset_id_fk` FOREIGN KEY (`dataset_id`) REFERENCES `datasets`(`dataset_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `job_runs` (
	`run_id` text PRIMARY KEY,
	`job_id` text NOT NULL,
	`scheduled_for` text NOT NULL,
	`trigger_source` text NOT NULL,
	`status` text NOT NULL,
	`lease_owner` text,
	`lease_expires_at` text,
	`fencing_token` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`started_at` text,
	`finished_at` text,
	CONSTRAINT `fk_job_runs_job_id_jobs_job_id_fk` FOREIGN KEY (`job_id`) REFERENCES `jobs`(`job_id`) ON DELETE CASCADE,
	CONSTRAINT `job_runs_job_id_scheduled_for_unique` UNIQUE(`job_id`,`scheduled_for`)
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`job_id` text PRIMARY KEY,
	`operation_id` text NOT NULL,
	`extension_id` text,
	`owner_actor_id` text NOT NULL,
	`grant_id` text,
	`trigger_json` text NOT NULL,
	`misfire_policy` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`stale_after_ms` integer DEFAULT 3600000 NOT NULL,
	`next_run_at` text,
	`last_success_at` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_dataset_snapshots_ds` ON `dataset_snapshots` (`dataset_id`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_entity_links_left` ON `entity_links` (`left_uri`);--> statement-breakpoint
CREATE INDEX `idx_entity_links_right` ON `entity_links` (`right_uri`);--> statement-breakpoint
CREATE INDEX `idx_job_runs_job_started` ON `job_runs` (`job_id`,"started_at" desc);--> statement-breakpoint
CREATE INDEX `idx_job_runs_status_lease` ON `job_runs` (`status`,`lease_expires_at`);