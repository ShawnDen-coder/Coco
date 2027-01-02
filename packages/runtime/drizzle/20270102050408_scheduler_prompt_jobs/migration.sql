ALTER TABLE `job_runs` ADD `session_id` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `title` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `prompt` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `model_json` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `target_mode` text DEFAULT 'new_session' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `target_session_id` text;--> statement-breakpoint
ALTER TABLE `jobs` DROP COLUMN `operation_id`;--> statement-breakpoint
ALTER TABLE `jobs` DROP COLUMN `extension_id`;--> statement-breakpoint
ALTER TABLE `jobs` DROP COLUMN `grant_id`;