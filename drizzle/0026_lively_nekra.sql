ALTER TABLE `filmProject` ADD `bgmVolume` real DEFAULT 0.35 NOT NULL;--> statement-breakpoint
ALTER TABLE `filmProject` ADD `bgmFadeIn` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `filmProject` ADD `bgmFadeOut` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `filmProject` ADD `bgmLoop` integer DEFAULT true NOT NULL;