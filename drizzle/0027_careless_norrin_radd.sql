CREATE TABLE `scriptRevision` (
	`id` text PRIMARY KEY NOT NULL,
	`projectId` text NOT NULL,
	`userId` text NOT NULL,
	`at` text NOT NULL,
	`reason` text NOT NULL,
	`markdown` text NOT NULL,
	`reviewSnapshot` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`projectId`) REFERENCES `production`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `script_revision_project_at_idx` ON `scriptRevision` (`projectId`,`at`);--> statement-breakpoint
CREATE INDEX `script_revision_user_idx` ON `scriptRevision` (`userId`);