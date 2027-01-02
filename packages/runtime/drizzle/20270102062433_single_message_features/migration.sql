ALTER TABLE `session_meta` ADD `pinned_history_id` text;--> statement-breakpoint
ALTER TABLE `session_meta` ADD `forked_from_session_id` text;--> statement-breakpoint
ALTER TABLE `session_meta` ADD `forked_from_message_id` text;--> statement-breakpoint
ALTER TABLE `session_meta` ADD `parent_session_id` text;--> statement-breakpoint
ALTER TABLE `session_meta` ADD `placement` text;