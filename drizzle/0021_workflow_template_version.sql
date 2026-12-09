CREATE TABLE `workflowTemplateVersion` (
	`id` text PRIMARY KEY NOT NULL,
	`workflowTemplateId` text NOT NULL,
	`userId` text NOT NULL,
	`reason` text NOT NULL,
	`rawJson` text,
	`paramMap` text,
	`workflowIO` text,
	`positions` text,
	`sourceChecksum` text,
	`sourceMtime` integer,
	`taskType` text DEFAULT 'TXT2IMG' NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`workflowTemplateId`) REFERENCES `workflowTemplate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `wtv_tpl_created_idx` ON `workflowTemplateVersion` (`workflowTemplateId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `wtv_user_idx` ON `workflowTemplateVersion` (`userId`);
