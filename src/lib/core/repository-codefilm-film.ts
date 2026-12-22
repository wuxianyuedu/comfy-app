/**
 * `repository-codefilm-film.ts` — `codeFilm` 表仓储（合同持久化 + 版本）。
 *
 * 从 `./repository-codefilm` 按 `max-classes-per-file`（ISSUE #6444）拆出：
 * 入口 `./repository-codefilm` 原样转出，调用方导入路径不变。
 *
 * 归属：所有按用户取的入口都把 `userId` 带进 WHERE（不先取行再在内存里比），
 * 越权访问与「不存在」同形。
 */
import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { db } from "~/lib/db";
import { codeFilm, type CodeFilm } from "~/server/db/schema";
import { parseJsonColumn } from "~/server/db/json-columns";
import { DrizzleRepository } from "./repository-base";
import { NotFoundError } from "./errors";

/** 合同保存入参：`contract` 是已过 schema 校验的规范化 JSON。 */
export type CodeFilmSaveInput = {
  contract: unknown;
  projectId?: string | null;
  title: string;
};

export class CodeFilmRepository extends DrizzleRepository<CodeFilm> {
  constructor() {
    super(codeFilm, codeFilm.id);
  }

  /** 新建一部成片（version = 1）。 */
  async createForUser(userId: string, input: CodeFilmSaveInput): Promise<CodeFilm> {
    const rows = await db
      .insert(codeFilm)
      .values({
        contract: parseJsonColumn("codeFilm.contract", input.contract, userId),
        projectId: input.projectId ?? null,
        title: input.title,
        userId,
        version: 1,
      })
      .returning();
    const row = rows[0];
    if (row === undefined) {
      throw new Error("codeFilm 插入未返回行");
    }
    return row;
  }

  /** 按用户取单条（越权 = 不存在）。 */
  async findByIdForUser(userId: string, id: string): Promise<CodeFilm | null> {
    const rows = await db
      .select()
      .from(codeFilm)
      .where(and(eq(codeFilm.id, id), eq(codeFilm.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 覆盖保存：给了 `contract` 就整份替换并 `version + 1`；标题 / 项目 id 可单独改。 */
  async saveForUser(
    userId: string,
    id: string,
    input: Partial<CodeFilmSaveInput>,
  ): Promise<CodeFilm> {
    const owned = await this.findByIdForUser(userId, id);
    if (owned === null) {
      throw new NotFoundError("代码成片不存在");
    }
    const patch: Partial<typeof codeFilm.$inferInsert> = {};
    if (input.title !== undefined) {
      patch.title = input.title;
    }
    if (input.projectId !== undefined) {
      patch.projectId = input.projectId;
    }
    if (input.contract !== undefined) {
      patch.contract = parseJsonColumn("codeFilm.contract", input.contract, id);
      patch.version = owned.version + 1;
    }
    const rows = await db.update(codeFilm).set(patch).where(eq(codeFilm.id, id)).returning();
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("代码成片不存在");
    }
    return row;
  }

  /** 用户的所有成片（最近更新在前）。 */
  async listByUser(userId: string): Promise<Array<CodeFilm>> {
    return db
      .select()
      .from(codeFilm)
      .where(eq(codeFilm.userId, userId))
      .orderBy(desc(codeFilm.updatedAt))
      .limit(100);
  }

  /** 合成成片地址回写（只动这一列；`updatedAt` 由 `$onUpdate` 负责）。 */
  async setFinalVideo(id: string, finalVideo: string): Promise<void> {
    await db.update(codeFilm).set({ finalVideo }).where(eq(codeFilm.id, id));
  }
}

export const codeFilmRepository = new CodeFilmRepository();
