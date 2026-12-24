/* sequential-await: 旧留档必须按原顺序逐条写入独立表，事务内串行执行 */
/**
 * `repository-script-revision.ts` — 剧本历史版本仓储
 *
 * 每次 AI 改写 / 回退覆盖前，把旧剧本正文与当时的评审判定快照写进
 * `scriptRevision` 独立行；写入后按可配上限（缺省 30）裁掉最旧的版本。
 * 旧数据里压在 `production.scriptReview.revisions` 的留档由
 * {@link ScriptRevisionRepository.migrateLegacyRevisions} 一次性迁入并清空旧键。
 *
 * @module core/repository-script-revision — 剧本历史版本仓储
 */
import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "~/lib/db";
import { parseJsonColumn, production, scriptRevision } from "~/server/db/schema";
import type { Production } from "~/server/db/schema";
import { normalizeScriptReviewState } from "~/lib/production/review-types";
import {
  resolveScriptRevisionLimit,
  type ScriptRevisionReason,
} from "~/lib/production/script-revision";
import { DrizzleRepository } from "./repository-base";
import type { DbExecutor } from "./repository-executor-types";

export type ScriptRevisionRow = typeof scriptRevision.$inferSelect;

export type ScriptRevisionSnapshotInput = {
  at?: Date;
  markdown: string;
  projectId: string;
  reason: ScriptRevisionReason;
  reviewSnapshot: unknown;
  userId: string;
};

export class ScriptRevisionRepository extends DrizzleRepository<ScriptRevisionRow> {
  constructor() {
    super(scriptRevision, scriptRevision.id);
  }

  /**
   * 留一份旧版并裁剪到上限。空剧本不值得占一条（返回 null）。
   * 传 `executor` 时沿用调用方事务；否则自己开事务保证「写入 + 裁剪」原子。
   */
  async snapshot(
    input: ScriptRevisionSnapshotInput,
    executor?: DbExecutor,
  ): Promise<ScriptRevisionRow | null> {
    if (input.markdown === "") {
      return null;
    }
    const limit = resolveScriptRevisionLimit();
    const run = async (tx: DbExecutor): Promise<ScriptRevisionRow | null> => {
      const inserted = await tx
        .insert(scriptRevision)
        .values({
          projectId: input.projectId,
          userId: input.userId,
          at: input.at ?? new Date(),
          reason: input.reason,
          markdown: input.markdown,
          reviewSnapshot: parseJsonColumn(
            "scriptRevision.reviewSnapshot",
            input.reviewSnapshot,
            input.projectId,
          ),
        })
        .returning();
      await this.trim(input.projectId, limit, tx);
      return inserted[0] ?? null;
    };
    if (executor !== undefined) {
      return run(executor);
    }
    return db.transaction(run);
  }

  /** 某项目的历史版本（新的在前；保留上限已由写入侧裁剪）。 */
  async listForProject(
    userId: string,
    projectId: string,
    executor?: DbExecutor,
  ): Promise<Array<ScriptRevisionRow>> {
    const exec = executor ?? db;
    return exec
      .select()
      .from(scriptRevision)
      .where(and(eq(scriptRevision.userId, userId), eq(scriptRevision.projectId, projectId)))
      .orderBy(desc(scriptRevision.at), desc(scriptRevision.id));
  }

  /** 按版本 id 取一条（同时限定用户与项目，鉴权条件不是装饰）。 */
  async findByIdForProject(
    userId: string,
    projectId: string,
    revisionId: string,
    executor?: DbExecutor,
  ): Promise<ScriptRevisionRow | null> {
    const exec = executor ?? db;
    const rows = await exec
      .select()
      .from(scriptRevision)
      .where(
        and(
          eq(scriptRevision.userId, userId),
          eq(scriptRevision.projectId, projectId),
          eq(scriptRevision.id, revisionId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * 旧 JSON 留档一次性迁入：`production.scriptReview.revisions`
   * 里存的旧版逐条写成 `legacy` 行，并在同一事务里把旧键清空（保留 review / history /
   * humanVerdict）。再调用时旧键已空 → 直接返回 false，不会重复迁。
   */
  async migrateLegacyRevisions(
    userId: string,
    projectId: string,
    row: Production,
  ): Promise<boolean> {
    if (normalizeScriptReviewState(row.scriptReview).revisions.length === 0) {
      return false;
    }
    return db.transaction(async (tx) => {
      const rows = await tx
        .select({ scriptReview: production.scriptReview })
        .from(production)
        .where(and(eq(production.id, projectId), eq(production.userId, userId)))
        .limit(1);
      const fresh = rows[0];
      if (!fresh) {
        return false;
      }
      const state = normalizeScriptReviewState(fresh.scriptReview);
      if (state.revisions.length === 0) {
        return false;
      }
      const snapshot = {
        review: state.review,
        history: state.history,
        humanVerdict: state.humanVerdict,
      };
      const limit = resolveScriptRevisionLimit();
      for (const legacy of state.revisions) {
        const parsedAt = Date.parse(legacy.at);
        await tx.insert(scriptRevision).values({
          projectId,
          userId,
          at: Number.isNaN(parsedAt) ? new Date() : new Date(parsedAt),
          reason: "legacy",
          markdown: legacy.markdown,
          reviewSnapshot: parseJsonColumn("scriptRevision.reviewSnapshot", snapshot, projectId),
        });
      }
      await tx
        .update(production)
        .set({
          scriptReview: parseJsonColumn(
            "production.scriptReview",
            { ...snapshot, revisions: [] },
            projectId,
          ),
          updatedAt: new Date(),
        })
        .where(and(eq(production.id, projectId), eq(production.userId, userId)));
      await this.trim(projectId, limit, tx);
      return true;
    });
  }

  /** 裁剪：每组只保留最近 `limit` 条（按时间倒序，同刻按 id 兜稳定序）。 */
  private async trim(projectId: string, limit: number, executor: DbExecutor): Promise<void> {
    const keep = await executor
      .select({ id: scriptRevision.id })
      .from(scriptRevision)
      .where(eq(scriptRevision.projectId, projectId))
      .orderBy(desc(scriptRevision.at), desc(scriptRevision.id))
      .limit(limit);
    const keepIds = new Set(keep.map((row) => row.id));
    const all = await executor
      .select({ id: scriptRevision.id })
      .from(scriptRevision)
      .where(eq(scriptRevision.projectId, projectId));
    const staleIds: Array<string> = [];
    for (const row of all) {
      if (!keepIds.has(row.id)) {
        staleIds.push(row.id);
      }
    }
    if (staleIds.length === 0) {
      return;
    }
    await executor.delete(scriptRevision).where(inArray(scriptRevision.id, staleIds));
  }
}

export const scriptRevisionRepository = new ScriptRevisionRepository();
