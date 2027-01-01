ALTER TABLE `audit_logs` ADD `session_id` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `tool_call_id` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `changeset_id` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `approval_id` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `cli_name` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `cli_version` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `command_path` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `mode` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `exit_code` integer;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `duration_ms` integer;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `data_ref` text;--> statement-breakpoint
CREATE INDEX `idx_audit_logs_session` ON `audit_logs` (`session_id`,"ts" desc);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_cli` ON `audit_logs` (`cli_name`,"ts" desc);