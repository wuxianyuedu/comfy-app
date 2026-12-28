/**
 * 项目删除的**级联收口** —— Next 服务端入口。
 *
 * 实现与顺序收在纯 Node 的 `delete-project-cascade-core.ts`（MCP 的
 * `workshop_delete_project` 走同一份核心）；本文件只负责把 Next 的 `db`
 * 注入进去，保留 `project.delete` 的 `server-only` 边界。
 */
import "server-only";

import { db } from "~/lib/db";
import { deleteProjectCascadeWith } from "./delete-project-cascade-core";

/** 删除项目及其全部附属行与磁盘产物；项目不存在 / 不归属该用户时返回 false
 *  （一行不动）。磁盘清理失败不抛——记 warn 后继续（与 task.delete 同口径）。 */
export async function deleteProjectCascade(userId: string, projectId: string): Promise<boolean> {
  return deleteProjectCascadeWith(db, userId, projectId);
}
