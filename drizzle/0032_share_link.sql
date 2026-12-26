CREATE TABLE `shareLink` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`objectType` text NOT NULL,
	`objectId` text NOT NULL,
	`projectId` text,
	`permission` text DEFAULT 'view' NOT NULL,
	`recipient` text DEFAULT '' NOT NULL,
	`watermark` integer DEFAULT true NOT NULL,
	`expiresAt` text NOT NULL,
	`revokedAt` text,
	`lastAccessedAt` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_link_user_created_idx` ON `shareLink` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `share_link_object_idx` ON `shareLink` (`objectType`,`objectId`);