CREATE TABLE `scene` (
	`id` text PRIMARY KEY NOT NULL,
	`projectId` text NOT NULL,
	`episodeId` text,
	`heading` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`time` text DEFAULT '' NOT NULL,
	`action` text DEFAULT '' NOT NULL,
	`dialogue` text DEFAULT '' NOT NULL,
	`shotCount` integer DEFAULT 0 NOT NULL,
	`sortIndex` integer DEFAULT 0 NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`projectId`) REFERENCES `production`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`episodeId`) REFERENCES `episode`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scene_project_sort_idx` ON `scene` (`projectId`,`sortIndex`);--> statement-breakpoint
CREATE INDEX `scene_episode_idx` ON `scene` (`episodeId`);--> statement-breakpoint
CREATE TABLE `shot` (
	`id` text PRIMARY KEY NOT NULL,
	`projectId` text NOT NULL,
	`episodeId` text,
	`sceneId` text,
	`index` integer DEFAULT 0 NOT NULL,
	`sortIndex` integer DEFAULT 0 NOT NULL,
	`sceneHeading` text DEFAULT '' NOT NULL,
	`shotType` text DEFAULT 'medium' NOT NULL,
	`cameraMove` text,
	`description` text DEFAULT '' NOT NULL,
	`promptHints` text,
	`negativeHints` text,
	`characterIds` text DEFAULT '[]' NOT NULL,
	`skillSlug` text,
	`promptOverridden` integer,
	`status` text DEFAULT 'idle' NOT NULL,
	`taskId` text,
	`imageUrl` text,
	`referenceImages` text,
	`referenceRoles` text,
	`dialogue` text,
	`voice` text,
	`audioUrl` text,
	`approved` integer,
	`review` text,
	`videoQC` text,
	`previewUrl` text,
	`motion` text,
	`duration` real,
	`transition` text,
	`clipStatus` text,
	`clipUrl` text,
	`videoVia` text,
	`lipSyncNotice` text,
	`lipSync` text,
	`segments` text,
	`anchors` text,
	`continuityFromShotId` text,
	`coverageFromShotId` text,
	`coveragePreset` text,
	`screenDirection` text,
	`axisSide` text,
	`actionBeat` text,
	`dialogueTiming` text,
	`soundMood` text,
	`notes` text,
	`cameraFocalLength` real,
	`reworkHistory` text,
	`clipTaskId` text,
	`params` text DEFAULT '{}' NOT NULL,
	`prompt` text DEFAULT '' NOT NULL,
	`negativePrompt` text DEFAULT '' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`projectId`) REFERENCES `production`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`episodeId`) REFERENCES `episode`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`sceneId`) REFERENCES `scene`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `shot_project_index_idx` ON `shot` (`projectId`,`index`);--> statement-breakpoint
CREATE INDEX `shot_scene_idx` ON `shot` (`sceneId`);--> statement-breakpoint
CREATE INDEX `shot_episode_idx` ON `shot` (`episodeId`);--> statement-breakpoint
CREATE INDEX `shot_status_idx` ON `shot` (`status`);--> statement-breakpoint
CREATE INDEX `shot_task_idx` ON `shot` (`taskId`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_seriesAsset` (
	`id` text PRIMARY KEY NOT NULL,
	`seriesId` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`alias` text,
	`shotId` text,
	`data` text DEFAULT '{}' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`refCount` integer DEFAULT 0 NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`seriesId`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shotId`) REFERENCES `shot`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_seriesAsset`("id", "seriesId", "kind", "name", "alias", "shotId", "data", "version", "refCount", "createdAt", "updatedAt") SELECT "id", "seriesId", "kind", "name", "alias", NULL, "data", "version", "refCount", "createdAt", "updatedAt" FROM `seriesAsset`;--> statement-breakpoint
DROP TABLE `seriesAsset`;--> statement-breakpoint
ALTER TABLE `__new_seriesAsset` RENAME TO `seriesAsset`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `series_asset_series_idx` ON `seriesAsset` (`seriesId`);--> statement-breakpoint
CREATE INDEX `series_asset_shot_idx` ON `seriesAsset` (`shotId`);--> statement-breakpoint
CREATE UNIQUE INDEX `series_asset_series_kind_name_uniq` ON `seriesAsset` (`seriesId`,`kind`,`name`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_task` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`type` text NOT NULL,
	`prompt` text NOT NULL,
	`negativePrompt` text,
	`params` text NOT NULL,
	`workflowName` text NOT NULL,
	`workflowSnapshot` text,
	`projectId` text,
	`shotId` text,
	`referenceImages` text,
	`status` text DEFAULT 'QUEUED' NOT NULL,
	`promptId` text,
	`progress` integer DEFAULT 0 NOT NULL,
	`resultImages` text,
	`logs` text,
	`rawCli` text,
	`error` text,
	`validationErrors` text,
	`createdAt` text NOT NULL,
	`finishedAt` text,
	`claimedBy` text,
	`claimedAt` text,
	`execPayload` text,
	`progressNode` text,
	`parentId` text,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shotId`) REFERENCES `shot`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_task`("id", "userId", "type", "prompt", "negativePrompt", "params", "workflowName", "workflowSnapshot", "projectId", "shotId", "referenceImages", "parentId", "status", "sortOrder", "priority", "promptId", "progress", "resultImages", "logs", "rawCli", "error", "validationErrors", "createdAt", "finishedAt", "claimedBy", "claimedAt", "execPayload", "progressNode") SELECT "id", "userId", "type", "prompt", "negativePrompt", "params", "workflowName", "workflowSnapshot", "projectId", "shotId", "referenceImages", "parentId", "status", "sortOrder", "priority", "promptId", "progress", "resultImages", "logs", "rawCli", "error", "validationErrors", "createdAt", "finishedAt", "claimedBy", "claimedAt", "execPayload", "progressNode" FROM `task`;--> statement-breakpoint
DROP TABLE `task`;--> statement-breakpoint
ALTER TABLE `__new_task` RENAME TO `task`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `task_user_created_idx` ON `task` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `task_project_shot_idx` ON `task` (`projectId`,`shotId`);--> statement-breakpoint
CREATE INDEX `task_status_finished_idx` ON `task` (`status`,`finishedAt`);--> statement-breakpoint
CREATE INDEX `task_prompt_id_idx` ON `task` (`promptId`);--> statement-breakpoint
CREATE INDEX `task_claimed_by_idx` ON `task` (`status`,`claimedBy`);--> statement-breakpoint
CREATE INDEX `task_claim_order_idx` ON `task` (`status`,`claimedBy`,`sortOrder`,`createdAt`);--> statement-breakpoint
CREATE INDEX `task_priority_order_idx` ON `task` (`status`,`claimedBy`,`priority`,`sortOrder`,`createdAt`);--> statement-breakpoint
CREATE TABLE `__new_filmShot` (
	`id` text PRIMARY KEY NOT NULL,
	`filmId` text NOT NULL,
	`shotId` text,
	`order` integer NOT NULL,
	`heading` text,
	`prompt` text NOT NULL,
	`negative` text,
	`params` text,
	`taskId` text,
	`status` text DEFAULT 'IDLE' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`videoPath` text,
	`duration` real,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`filmId`) REFERENCES `filmProject`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shotId`) REFERENCES `shot`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_filmShot`("id", "filmId", "shotId", "order", "heading", "prompt", "negative", "params", "taskId", "status", "progress", "videoPath", "duration", "createdAt", "updatedAt") SELECT "id", "filmId", "shotId", "order", "heading", "prompt", "negative", "params", "taskId", "status", "progress", "videoPath", "duration", "createdAt", "updatedAt" FROM `filmShot`;--> statement-breakpoint
DROP TABLE `filmShot`;--> statement-breakpoint
ALTER TABLE `__new_filmShot` RENAME TO `filmShot`;--> statement-breakpoint
CREATE INDEX `film_shot_film_order_idx` ON `filmShot` (`filmId`,`order`);