/**
 * `repository-film-shot.ts` — 镜头（FilmShot）仓储（Drizzle 版）。
 *
 * 从 `./repository-film` 按 `max-classes-per-file`（ISSUE #6444）拆出（同
 * `./repository-film-project` 的说明）。入口 `./repository-film` 原样转出。
 */
import "server-only";

import { db } from "~/lib/db";
import { filmShot, parseJsonColumn, parseOptionalJsonColumn } from "~/server/db/schema";
import type { DbExecutor } from "./repository-executor-types";
import { eq, and, asc, inArray, isNotNull } from "drizzle-orm";

export class FilmShotRepository {
  async createMany(
    filmId: string,
    shots: Array<{
      heading?: string | null;
      negative?: string | null;
      order: number;
      params: unknown;
      prompt: string;
      /** 关联的统一镜头 id（Phase 5 回写用）；自由建片时为空。 */
      shotId?: string | null;
    }>,
    executor?: DbExecutor,
  ): Promise<void> {
    const exec = executor ?? db;
    await exec.insert(filmShot).values(
      shots.map((shot) => ({
        filmId,
        shotId: shot.shotId ?? null,
        order: shot.order,
        heading: shot.heading ?? null,
        prompt: shot.prompt,
        negative: shot.negative ?? null,
        status: "IDLE",
        params: parseOptionalJsonColumn("filmShot.params", shot.params, `${filmId}:${shot.order}`),
      })),
    );
  }

  async listByFilm(
    filmId: string,
    opts: { onlyWithVideo?: boolean; status?: string } = {},
  ): Promise<
    Array<{
      duration: number | null;
      heading: string | null;
      id: string;
      negative: string | null;
      order: number;
      params: unknown;
      progress: number;
      prompt: string;
      shotId: string | null;
      status: string;
      taskId: string | null;
      videoPath: string | null;
    }>
  > {
    const where = and(
      eq(filmShot.filmId, filmId),
      /* 过滤值空串与缺省同义 = 不加该条件（查询参数可能出现空串） */
      opts.status !== undefined && opts.status !== ""
        ? eq(filmShot.status, opts.status)
        : undefined,
      opts.onlyWithVideo === true ? isNotNull(filmShot.videoPath) : undefined,
    );
    return db.select().from(filmShot).where(where).orderBy(asc(filmShot.order));
  }

  async markQueued(shotId: string, taskId: string): Promise<void> {
    await db
      .update(filmShot)
      .set({ taskId, status: "QUEUED", progress: 0 })
      .where(eq(filmShot.id, shotId));
  }

  async markFailed(shotId: string): Promise<void> {
    await db.update(filmShot).set({ status: "FAILED" }).where(eq(filmShot.id, shotId));
  }

  async updateFromTask(
    shotId: string,
    data: {
      duration?: number | null;
      progress: number;
      status: string;
      videoPath?: string | null;
    },
  ): Promise<void> {
    await db
      .update(filmShot)
      .set({
        status: data.status,
        progress: data.progress,
        videoPath: data.videoPath ?? undefined,
        duration: data.duration ?? null,
      })
      .where(eq(filmShot.id, shotId));
  }

  /** 只改镜头参数里的几个键（ISSUE #5244）：TTS 任务 id / 重试计数 / 产物地址与视频任务态互不覆盖。
   *  读改写收在调用方（建任务前已读 params），这里整体写回当前值。 */
  async patchParams(shotId: string, patch: Record<string, unknown>): Promise<void> {
    const rows = await db
      .select({ params: filmShot.params })
      .from(filmShot)
      .where(eq(filmShot.id, shotId))
      .limit(1);
    const current = rows[0]?.params;
    const base =
      current !== null && typeof current === "object" && !Array.isArray(current) ? current : {};
    await db
      .update(filmShot)
      .set({ params: parseJsonColumn("filmShot.params", { ...base, ...patch }, shotId) })
      .where(eq(filmShot.id, shotId));
  }

  async listActiveWithTask(filmId: string): Promise<Array<{ id: string; taskId: string | null }>> {
    return db
      .select({ id: filmShot.id, taskId: filmShot.taskId })
      .from(filmShot)
      .where(
        and(
          eq(filmShot.filmId, filmId),
          inArray(filmShot.status, ["QUEUED", "RUNNING"]),
          isNotNull(filmShot.taskId),
        ),
      );
  }

  async markAllActiveFailed(filmId: string, executor?: DbExecutor): Promise<void> {
    const exec = executor ?? db;
    await exec
      .update(filmShot)
      .set({ status: "FAILED" })
      .where(and(eq(filmShot.filmId, filmId), inArray(filmShot.status, ["QUEUED", "RUNNING"])));
  }

  /** 重跑恢复口：把失败 / 超时镜头重置回 IDLE 并摘掉旧任务挂链，让 `startFilm`
   *  只重跑没完成的镜头——已 SUCCEEDED 的镜头保留视频不动。只在影片已被判
   *  FAILED 后由 startFilm 调用；在飞任务的撤单由超时/取消路径先行完成。 */
  async markFailedShotsIdle(filmId: string): Promise<void> {
    await db
      .update(filmShot)
      .set({ status: "IDLE", taskId: null, progress: 0 })
      .where(and(eq(filmShot.filmId, filmId), inArray(filmShot.status, ["FAILED", "TIMEOUT"])));
  }
}

export const filmShotRepository = new FilmShotRepository();
