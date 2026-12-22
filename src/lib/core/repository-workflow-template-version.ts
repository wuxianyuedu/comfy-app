/**
 * `repository-workflow-template-version.ts` — 工作流版本快照仓储（ISSUE #6355）
 *
 * 只做一件领域动作：**覆盖前留一份**。写入侧（同步 / 从 JSON 更新 / 还原）在把
 * 新内容落到主表之前调用 {@link WorkflowTemplateVersionRepository.snapshot}，
 * 把「即将被顶掉的那一版」逐字存进 `workflowTemplateVersion`，再按
 * `WORKFLOW_VERSION_LIMIT` 裁掉最旧的几份 —— 清理只发生在写入时，所以库体积
 * 的天花板就是「工作流数 × 每个上限条数的 RAW 大小」，不会随使用时长无限膨胀。
 *
 * 为什么快照里连 paramMap / workflowIO 一起存：还原必须把「这一版当时长得什么样」
 * 整行还回去，只回 RAW 会让连线指向已经不存在的端口（#4377 的断线报告变成常态）。
 *
 * @module core/repository-workflow-template-version — 工作流版本快照仓储
 */
import "server-only";

import { db } from "~/lib/db";
import {
  parseOptionalJsonColumn,
  workflowTemplateVersion,
  type WorkflowTemplate,
  type WorkflowTemplateVersion,
} from "~/server/db/schema";
import { DrizzleRepository } from "./repository-base";
import type { DbExecutor } from "./repository-executor-types";
import { firstRowRequired } from "./repository-row";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import type { WorkflowVersionReason } from "~/lib/workflow/workflow-version";

/** 快照的列集：清单页不该为了数节点把整图拖出来（列表只下发摘要）。 */
export type WorkflowTemplateVersionSummaryRow = {
  createdAt: Date;
  id: string;
  reason: string;
  workflowTemplateId: string;
};

export class WorkflowTemplateVersionRepository extends DrizzleRepository<WorkflowTemplateVersion> {
  constructor() {
    super(workflowTemplateVersion, workflowTemplateVersion.id);
  }

  /** 把「即将被覆盖的那一版」存成一份快照，再把该工作流的快照裁到 `limit` 条。
   *
   *  `template` 是**覆盖前**从库里读到的那一行（`reason` 说明是谁要顶掉它）。
   *  裁剪与写入在同一个 `db.transaction` 内：并发两次同步时不至于把刚写进去的
   *  快照又按旧数量算掉一条。
   *
   *  返回 null = 这一版**不值得留**（RAW 原件都没有，顶掉它不丢任何东西；
   *  此时也不该占一条上限名额）。 */
  async snapshot(
    template: WorkflowTemplate,
    reason: WorkflowVersionReason,
    limit: number,
    executor?: DbExecutor,
  ): Promise<WorkflowTemplateVersion | null> {
    if (template.rawJson === null) {
      return null;
    }
    const run = async (tx: DbExecutor): Promise<WorkflowTemplateVersion | null> => {
      const inserted = await tx
        .insert(workflowTemplateVersion)
        .values({
          workflowTemplateId: template.id,
          userId: template.userId,
          reason,
          rawJson: parseOptionalJsonColumn(
            "workflowTemplateVersion.rawJson",
            template.rawJson,
            template.id,
          ),
          paramMap: parseOptionalJsonColumn(
            "workflowTemplateVersion.paramMap",
            template.paramMap,
            template.id,
          ),
          workflowIO: parseOptionalJsonColumn(
            "workflowTemplateVersion.workflowIO",
            template.workflowIO,
            template.id,
          ),
          positions: parseOptionalJsonColumn(
            "workflowTemplateVersion.positions",
            template.positions,
            template.id,
          ),
          sourceChecksum: template.sourceChecksum,
          sourceMtime: template.sourceMtime,
          taskType: template.taskType,
        })
        .returning();
      const row = inserted[0] ?? null;
      await this.trim(template.id, limit, tx);
      return row ?? null;
    };
    if (executor !== undefined) {
      return run(executor);
    }
    return db.transaction(run);
  }

  /** 裁剪：只保留最近 `limit` 条（按 `createdAt` 倒序，同刻按 id 兜个稳定序）。 */
  private async trim(id: string, limit: number, executor?: DbExecutor): Promise<void> {
    const run = async (tx: DbExecutor): Promise<void> => {
      const keep = await tx
        .select({ id: workflowTemplateVersion.id })
        .from(workflowTemplateVersion)
        .where(eq(workflowTemplateVersion.workflowTemplateId, id))
        .orderBy(desc(workflowTemplateVersion.createdAt), desc(workflowTemplateVersion.id))
        .limit(limit);
      const keepIds = keep.map((row) => row.id);
      const stale = await tx
        .select({ id: workflowTemplateVersion.id })
        .from(workflowTemplateVersion)
        .where(eq(workflowTemplateVersion.workflowTemplateId, id));
      const staleIds = stale.map((row) => row.id).filter((rowId) => !keepIds.includes(rowId));
      if (staleIds.length === 0) {
        return;
      }
      await tx.delete(workflowTemplateVersion).where(inArray(workflowTemplateVersion.id, staleIds));
    };
    if (executor !== undefined) {
      await run(executor);
      return;
    }
    await db.transaction(run);
  }

  /** 一条工作流的版本清单（新的在前，只给摘要列）。 */
  async listSummariesForUser(
    userId: string,
    id: string,
    limit: number,
  ): Promise<Array<WorkflowTemplateVersionSummaryRow>> {
    return db
      .select({
        id: workflowTemplateVersion.id,
        workflowTemplateId: workflowTemplateVersion.workflowTemplateId,
        reason: workflowTemplateVersion.reason,
        createdAt: workflowTemplateVersion.createdAt,
      })
      .from(workflowTemplateVersion)
      .where(
        and(
          eq(workflowTemplateVersion.userId, userId),
          eq(workflowTemplateVersion.workflowTemplateId, id),
        ),
      )
      .orderBy(desc(workflowTemplateVersion.createdAt), desc(workflowTemplateVersion.id))
      .limit(limit);
  }

  /** 取一条版本（带完整内容，还原时才需要；`userId` 是鉴权条件，不是装饰）。 */
  async findByIdForUser(
    userId: string,
    versionId: string,
  ): Promise<WorkflowTemplateVersion | null> {
    const rows = await db
      .select()
      .from(workflowTemplateVersion)
      .where(
        and(eq(workflowTemplateVersion.userId, userId), eq(workflowTemplateVersion.id, versionId)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** 这条工作流现在有几份快照（界面在空态时要能说出「还没有历史版本」而不是一片空白）。 */
  async countForTemplate(id: string): Promise<number> {
    const rows = await db
      .select({ value: count() })
      .from(workflowTemplateVersion)
      .where(eq(workflowTemplateVersion.workflowTemplateId, id));
    return rows[0]?.value ?? 0;
  }

  /** 删除单条快照（用户确认「不需要这一版了」）。 */
  async deleteForUser(userId: string, versionId: string): Promise<void> {
    await db
      .delete(workflowTemplateVersion)
      .where(
        and(eq(workflowTemplateVersion.userId, userId), eq(workflowTemplateVersion.id, versionId)),
      );
  }
}

/** 单例（与其余仓储同一种用法）。 */
export const workflowTemplateVersionRepository = new WorkflowTemplateVersionRepository();

/** 供 `repository-workflow-template` 的写入口直接建行（避免循环 import：
 *  那一侧只 import 本文件的单例，本文件不 import 它）。 */
export { firstRowRequired };
