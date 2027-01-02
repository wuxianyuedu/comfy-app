import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { cuid, dateNotNull, dateNull, user } from "./schema-common";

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
  (t) => [
    index("team_role_assignment_user_idx").on(t.userId),
    uniqueIndex("team_role_assignment_user_scope_uniq").on(t.userId, t.scopeType, t.scopeId),
  ],
);

/**
 * FR-TM-04 改动变更单：AI 对项目内容的写入先落成 pending 提案（before/after/patch/reason/runId），
 * 经 `run.approve` / `changeRequest.approve` 批准后才写入 production；驳回则一行不改。
 * 与 `auditLog` 共用 actor / runId / object 口径，审批动作同写一条审计流水。
 */
export const changeRequest = sqliteTable(
  "changeRequest",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull(),
    objectType: text("objectType").notNull().default("project_content"),
    objectId: text("objectId").notNull().default(""),
    action: text("action").notNull().default("update"),
    actorType: text("actorType").notNull().default("ai"),
    actorId: text("actorId"),
    runId: text("runId"),
    reason: text("reason").notNull().default(""),
    patch: text("patch").notNull(),
    before: text("before").notNull(),
    after: text("after").notNull(),
    status: text("status").notNull().default("pending"),
    decidedBy: text("decidedBy"),
    decisionNote: text("decisionNote").notNull().default(""),
    decidedAt: dateNull("decidedAt"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("change_request_project_status_idx").on(t.projectId, t.status),
    index("change_request_user_created_idx").on(t.userId, t.createdAt),
    index("change_request_run_idx").on(t.runId),
  ],
);

/**
 * FR-TM-05 分享链接：签名令牌携带对象 / 权限档 / 过期时间，本表保存归属与吊销状态。
 * 预览档一律烧录水印，`permission=download` 才可下载干净母版；撤销后已发出链接立即失效。
 */
export const shareLink = sqliteTable(
  "shareLink",
  {
    id: cuid(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    objectType: text("objectType").notNull(),
    objectId: text("objectId").notNull(),
    projectId: text("projectId"),
    permission: text("permission").notNull().default("view"),
    recipient: text("recipient").notNull().default(""),
    watermark: integer("watermark", { mode: "boolean" }).notNull().default(true),
    expiresAt: dateNotNull("expiresAt").notNull(),
    revokedAt: dateNull("revokedAt"),
    lastAccessedAt: dateNull("lastAccessedAt"),
    createdAt: dateNotNull("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: dateNotNull("updatedAt")
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("share_link_user_created_idx").on(t.userId, t.createdAt),
    index("share_link_object_idx").on(t.objectType, t.objectId),
  ],
);
