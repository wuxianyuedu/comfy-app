CREATE TABLE `changeRequest` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`projectId` text NOT NULL,
	`objectType` text DEFAULT 'project_content' NOT NULL,
	`objectId` text DEFAULT '' NOT NULL,
	`action` text DEFAULT 'update' NOT NULL,
	`actorType` text DEFAULT 'ai' NOT NULL,
	`actorId` text,
	`runId` text,
	`reason` text DEFAULT '' NOT NULL,
	`patch` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decidedBy` text,
	`decisionNote` text DEFAULT '' NOT NULL,
	`decidedAt` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `change_request_project_status_idx` ON `changeRequest` (`projectId`,`status`);--> statement-breakpoint
CREATE INDEX `change_request_user_created_idx` ON `changeRequest` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `change_request_run_idx` ON `changeRequest` (`runId`);--> statement-breakpoint
ALTER TABLE `auditLog` ADD `actorType` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `actorId` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `runId` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `action` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `objectType` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `objectId` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `projectId` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `before` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `after` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `outcome` text;--> statement-breakpoint
ALTER TABLE `auditLog` ADD `changeRequestId` text;--> statement-breakpoint
CREATE INDEX `audit_project_idx` ON `auditLog` (`projectId`);--> statement-breakpoint
CREATE INDEX `audit_object_idx` ON `auditLog` (`objectType`,`objectId`);--> statement-breakpoint
CREATE INDEX `audit_actor_idx` ON `auditLog` (`actorType`,`actorId`);