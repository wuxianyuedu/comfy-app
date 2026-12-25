CREATE TABLE `teamMember` (
	`userId` text PRIMARY KEY NOT NULL,
	`addedBy` text,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `teamRoleAssignment` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`role` text NOT NULL,
	`scopeType` text NOT NULL,
	`scopeId` text DEFAULT '' NOT NULL,
	`assignedBy` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `team_role_assignment_user_idx` ON `teamRoleAssignment` (`userId`);