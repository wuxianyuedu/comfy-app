/**
 * `repository-user-account.ts` — 用户（User）仓储（Drizzle 版）。
 *
 * 从 `./repository-user` 按 `max-classes-per-file`（ISSUE #6444）拆出：原文件装了四个
 * 仓储 + 跨表保存入口，规则只许一个文件一个类。入口 `./repository-user` 原样转出，
 * 既有调用方的导入路径不变。
 */
import "server-only";

import { db } from "~/lib/db";
import { firstRowOfExisting } from "./repository-row";
import { AppError } from "./errors";
import { user, type User } from "~/server/db/schema";
import { eq } from "drizzle-orm";

export class UserRepository {
  async findByEmail(email: string): Promise<User | null> {
    const rows = await db.select().from(user).where(eq(user.email, email)).limit(1);
    return rows[0] ?? null;
  }

  async createUser(input: { email: string; name: string | null; password: string }): Promise<User> {
    /* 并发首访（ISSUE #3866）：冷启动/首次登录时页面会并发发出多条请求，各自
     * 「findByEmail 得空 → insert」会撞 `user.email` 唯一索引，后到者裸 500。
     * 改独占插入 + 冲突后按 email 复读：同一 email 幂等收敛到同一行。 */
    const inserted = await db
      .insert(user)
      .values(input)
      .onConflictDoNothing({ target: user.email })
      .returning();
    const row = inserted[0];
    if (row) {
      return row;
    }
    const existing = await this.findByEmail(input.email);
    if (!existing) {
      throw new AppError("用户写入失败（唯一冲突后复读仍不存在）", "conflict.user_email", 409);
    }
    return existing;
  }

  async updateEmail(id: string, email: string): Promise<User> {
    const rows = await db.update(user).set({ email }).where(eq(user.id, id)).returning();
    return firstRowOfExisting(rows, `用户不存在: ${id}`);
  }

  async updatePassword(id: string, password: string): Promise<User> {
    const rows = await db.update(user).set({ password }).where(eq(user.id, id)).returning();
    return firstRowOfExisting(rows, `用户不存在: ${id}`);
  }
}

export const userRepository = new UserRepository();
