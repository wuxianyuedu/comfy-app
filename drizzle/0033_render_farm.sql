CREATE TABLE `renderFarmConfig` (
	`id` text PRIMARY KEY NOT NULL,
	`quota` text DEFAULT '{}' NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `renderNode` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`bootId` text DEFAULT '' NOT NULL,
	`capabilities` text DEFAULT '{}' NOT NULL,
	`rates` text DEFAULT '{}' NOT NULL,
	`lastSeenAt` text NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `task` ADD `priority` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `task_priority_order_idx` ON `task` (`status`,`claimedBy`,`priority`,`sortOrder`,`createdAt`);