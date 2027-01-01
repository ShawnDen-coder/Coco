CREATE TABLE `plugin_connections` (
	`owner` text PRIMARY KEY,
	`settings` text NOT NULL,
	`encrypted_secret` text NOT NULL
);
