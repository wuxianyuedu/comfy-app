/**
 * `repository-codefilm-render.ts` — `codeFilmRender` 表仓储（逐镜渲染历史）。
 *
 * 从 `./repository-codefilm` 按 `max-classes-per-file`（ISSUE #6444）拆出：
 * 入口 `./repository-codefilm` 原样转出，调用方导入路径不变。
 *
 * 终态不被覆盖：完成 / 失败 / 取消都走条件写（`WHERE status IN (…)`），
 * 取消与完成赛跑时先落地的那个算数。
 */
import "server-only";

import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "~/lib/db";
import {
  codeFilm,
  codeFilmRender,
  parseNullableJsonColumn,
  type CodeFilmRender,
} from "~/server/db/schema";
import type { RenderStatus } from "~/lib/codefilm/render-status";
import { DrizzleRepository } from "./repository-base";

/** 渲染行历史查询的排序（最近创建在前）。 */
const RENDER_ORDER = [desc(codeFilmRender.createdAt), desc(codeFilmRender.id)];

export class CodeFilmRenderRepository extends DrizzleRepository<CodeFilmRender> {
  constructor() {
    super(codeFilmRender, codeFilmRender.id);
  }

  /** 建一行渲染历史（PENDING）；同一镜允许并存多行，由 adoptedAt 选当前采用。 */
  async createRender(input: {
    backend: string;
    contractHash: string;
    filmId: string;
    shotId: string;
  }): Promise<CodeFilmRender> {
    const rows = await db
      .insert(codeFilmRender)
      .values({
        backend: input.backend,
        contractHash: input.contractHash,
        filmId: input.filmId,
        shotId: input.shotId,
        status: "PENDING",
      })
      .returning();
    const row = rows[0];
    if (row === undefined) {
      throw new Error("codeFilmRender 插入未返回行");
    }
    return row;
  }

  /** 按用户取单条（join 成片行判归属；越权 = 不存在）。 */
  async findByIdForUser(userId: string, id: string): Promise<CodeFilmRender | null> {
    const rows = await db
      .select({ render: codeFilmRender })
      .from(codeFilmRender)
      .innerJoin(codeFilm, eq(codeFilm.id, codeFilmRender.filmId))
      .where(and(eq(codeFilmRender.id, id), eq(codeFilm.userId, userId)))
      .limit(1);
    return rows[0]?.render ?? null;
  }

  /** 一部成片的全部渲染历史（最近在前）。 */
  async listByFilm(filmId: string): Promise<Array<CodeFilmRender>> {
    return db
      .select()
      .from(codeFilmRender)
      .where(eq(codeFilmRender.filmId, filmId))
      .orderBy(...RENDER_ORDER);
  }

  /** 同一镜是否已有排队 / 渲染中的行（重复触发的前置判据）。 */
  async findActiveByShot(filmId: string, shotId: string): Promise<CodeFilmRender | null> {
    const rows = await db
      .select()
      .from(codeFilmRender)
      .where(
        and(
          eq(codeFilmRender.filmId, filmId),
          eq(codeFilmRender.shotId, shotId),
          inArray(codeFilmRender.status, ["PENDING", "RUNNING"]),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** 条件领取：只把 PENDING 改成 RUNNING（返回是否抢到）。 */
  async markRunning(id: string, startedAt: Date): Promise<boolean> {
    return this.conditionalPatch(id, ["PENDING"], {
      startedAt,
      status: "RUNNING",
    });
  }

  /** 进度只进不退（乱序轮询不会把进度写回去）。 */
  async patchProgress(id: string, progress: number): Promise<void> {
    await db
      .update(codeFilmRender)
      .set({ progress: sql`MAX(${codeFilmRender.progress}, ${progress})` })
      .where(eq(codeFilmRender.id, id));
  }

  /** 终态写：只覆盖仍在 PENDING/RUNNING 的行（取消与完成赛跑时先落地者算数）。 */
  async finishIfRunning(
    id: string,
    patch: {
      durationMs?: number;
      error?: string;
      logs?: Array<string>;
      outputUrl?: string;
      progress?: number;
      status: Exclude<RenderStatus, "PENDING" | "RUNNING">;
    },
  ): Promise<boolean> {
    const { logs, ...rest } = patch;
    const rows = await db
      .update(codeFilmRender)
      .set({
        ...rest,
        ...(logs === undefined
          ? {}
          : { logs: parseNullableJsonColumn("codeFilmRender.logs", logs, id) }),
        finishedAt: new Date(),
      })
      .where(and(eq(codeFilmRender.id, id), inArray(codeFilmRender.status, ["PENDING", "RUNNING"])))
      .returning({ id: codeFilmRender.id });
    return rows.length > 0;
  }

  /** 取消：只取消仍在排队 / 渲染中的行（已终态返回 false）。 */
  async cancelIfActive(id: string): Promise<boolean> {
    return this.conditionalPatch(id, ["PENDING", "RUNNING"], {
      finishedAt: new Date(),
      status: "CANCELLED",
    });
  }

  /** 采用某一版：同一 (filmId, shotId) 的 adoptedAt 先全部清空，再指向目标（事务内）。 */
  async adopt(filmId: string, shotId: string, renderId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const target = await tx
        .select({ id: codeFilmRender.id, status: codeFilmRender.status })
        .from(codeFilmRender)
        .where(
          and(
            eq(codeFilmRender.id, renderId),
            eq(codeFilmRender.filmId, filmId),
            eq(codeFilmRender.shotId, shotId),
          ),
        )
        .limit(1);
      if (target[0]?.status !== "DONE") {
        return false;
      }
      await tx
        .update(codeFilmRender)
        .set({ adoptedAt: null })
        .where(
          and(
            eq(codeFilmRender.filmId, filmId),
            eq(codeFilmRender.shotId, shotId),
            isNotNull(codeFilmRender.adoptedAt),
          ),
        );
      await tx
        .update(codeFilmRender)
        .set({ adoptedAt: new Date() })
        .where(eq(codeFilmRender.id, renderId));
      return true;
    });
  }

  /** 该镜当前采用的版本（没有采用过则为 null）。 */
  async findAdoptedByShot(filmId: string, shotId: string): Promise<CodeFilmRender | null> {
    const rows = await db
      .select()
      .from(codeFilmRender)
      .where(
        and(
          eq(codeFilmRender.filmId, filmId),
          eq(codeFilmRender.shotId, shotId),
          isNotNull(codeFilmRender.adoptedAt),
        ),
      )
      .orderBy(desc(codeFilmRender.adoptedAt))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 该镜最近一次成功的版本（没有采用指针时的回落）。 */
  async findLatestDoneByShot(filmId: string, shotId: string): Promise<CodeFilmRender | null> {
    const rows = await db
      .select()
      .from(codeFilmRender)
      .where(
        and(
          eq(codeFilmRender.filmId, filmId),
          eq(codeFilmRender.shotId, shotId),
          eq(codeFilmRender.status, "DONE"),
        ),
      )
      .orderBy(...RENDER_ORDER)
      .limit(1);
    return rows[0] ?? null;
  }

  /** 条件写：仅当状态在 `from` 里才写（返回是否命中）。 */
  private async conditionalPatch(
    id: string,
    from: Array<RenderStatus>,
    patch: Partial<typeof codeFilmRender.$inferInsert>,
  ): Promise<boolean> {
    const checked =
      patch.logs === undefined
        ? patch
        : { ...patch, logs: parseNullableJsonColumn("codeFilmRender.logs", patch.logs, id) };
    const rows = await db
      .update(codeFilmRender)
      .set(checked)
      .where(and(eq(codeFilmRender.id, id), inArray(codeFilmRender.status, from)))
      .returning({ id: codeFilmRender.id });
    return rows.length > 0;
  }
}

export const codeFilmRenderRepository = new CodeFilmRenderRepository();
