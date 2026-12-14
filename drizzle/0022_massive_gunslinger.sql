CREATE TABLE `codeFilm` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`projectId` text,
	`title` text NOT NULL,
	`contract` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`finalVideo` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `codefilm_user_updated_idx` ON `codeFilm` (`userId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `codefilm_project_idx` ON `codeFilm` (`projectId`);--> statement-breakpoint
CREATE TABLE `codeFilmRender` (
	`id` text PRIMARY KEY NOT NULL,
	`filmId` text NOT NULL,
	`shotId` text NOT NULL,
	`backend` text DEFAULT 'blender' NOT NULL,
	`contractHash` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`logs` text,
	`outputUrl` text,
	`durationMs` integer,
	`error` text,
	`adoptedAt` text,
	`startedAt` text,
	`finishedAt` text,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`filmId`) REFERENCES `codeFilm`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `codefilm_render_film_shot_idx` ON `codeFilmRender` (`filmId`,`shotId`);--> statement-breakpoint
CREATE INDEX `codefilm_render_film_created_idx` ON `codeFilmRender` (`filmId`,`createdAt`);