DELETE FROM `teamRoleAssignment`
WHERE rowid NOT IN (
  SELECT MIN(rowid) FROM `teamRoleAssignment`
  GROUP BY `userId`, `scopeType`, `scopeId`
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_role_assignment_user_scope_uniq` ON `teamRoleAssignment` (`userId`,`scopeType`,`scopeId`);
