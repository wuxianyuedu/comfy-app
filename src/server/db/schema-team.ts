import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { cuid, dateNotNull, user } from "./schema-common";

/**
 * FR-TM-03 团队角色与对象级授权表。
 *
 * 本机单用户形态没有 teamMember 行 ⇒ 保留旧路径；一旦某用户被授予角色（写入
 * teamMember + teamRoleAssignment），其后每次受保护 procedure 都按 RBAC 矩阵与
 * 对象归属严格判决（`src/server/lib/rbac-enforce.ts`）。
 */
export const teamMember = sqliteTable("teamMember", {
  userId: text("userId")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  addedBy: text("addedBy"),
  createdAt: dateNotNull("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
});

export const teamRoleAssignment = sqliteTable(
  "teamRoleAssignment",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    scopeType: text("scopeType").notNull(),
    scopeId: text("scopeId").notNull().default(""),
    assignedBy: text("assignedBy"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [index("team_role_assignment_user_idx").on(t.userId)],
);
