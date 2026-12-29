CREATE TABLE `work_sites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`code` text,
	`color` text NOT NULL,
	`shift_minutes` integer NOT NULL,
	`km_per_shift` real NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_sites_name_uq` ON `work_sites` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `work_sites_code_uq` ON `work_sites` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `work_sites_default_uq` ON `work_sites` (`is_default`) WHERE "work_sites"."is_default" = 1;--> statement-breakpoint
ALTER TABLE `work_shift_days` ADD `site_id` integer REFERENCES work_sites(id);--> statement-breakpoint
ALTER TABLE `work_shift_days` ADD `minutes` integer;--> statement-breakpoint
-- The ordinary place, with the shift length (Lön) and distance (Bil) set so far.
INSERT INTO `work_sites` (`name`, `color`, `shift_minutes`, `km_per_shift`, `is_default`) VALUES (
	'Ordinarie',
	'blue',
	CAST(round(coalesce((SELECT json_extract(`value`, '$.shiftHours') FROM `settings` WHERE `key` = 'salary_settings'), 8) * 60) AS INTEGER),
	coalesce((SELECT json_extract(`value`, '$.kmPerShift') FROM `settings` WHERE `key` = 'fuel_settings'), 40),
	1
);
