CREATE TABLE `workspace_folders` (
	`folder_id` text PRIMARY KEY,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`collapsed` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
