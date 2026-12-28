/**
 * `repository-task-filter.ts` — Task 列表的 WHERE / ORDER BY（Drizzle 版）
 * @module core/repository-task-filter — 列表过滤与排序的唯一定义
 */
import "server-only";

import { db } from "~/lib/db";
import { task, workflowModelTag, workflowModelTagToWorkflowTemplate } from "~/server/db/schema";
import { exists, or, eq, and, inArray, desc, asc, sql } from "drizzle-orm";

/** listByUser / countByUser 共用的过滤条件（同一口径，别两处各写一套）。
 *  过滤值空串与缺省同义 = 不加该条件（查询参数可能出现空串）。 */
export function taskListWhere(
  userId: string,
  opts?: {
    dateFrom?: string | undefined;
    dateTo?: string | undefined;
    projectId?: string | undefined;
    q?: string | undefined;
    statusList?: Array<string> | undefined;
  },
) {
  const keyword = opts?.q?.trim() ?? "";
  const activityAt = sql`coalesce(${task.finishedAt}, ${task.claimedAt}, ${task.createdAt})`;
  return and(
    eq(task.userId, userId),
    opts?.projectId !== undefined && opts.projectId !== ""
      ? eq(task.projectId, opts.projectId)
      : undefined,
    opts?.statusList !== undefined && opts.statusList.length > 0
      ? inArray(task.status, opts.statusList)
      : undefined,
    /* 关键词（#5706）：提示词 / 工作流名 / 模型标签名任一命中。用 instr(lower())
     * 而不是 LIKE —— 用户输入里的 % / _ 不该被当通配符。 */
    keyword === ""
      ? undefined
      : or(
          sql`instr(lower(${task.prompt}), lower(${keyword})) > 0`,
          sql`instr(lower(${task.workflowName}), lower(${keyword})) > 0`,
          exists(
            db
              .select({ one: sql`1` })
              .from(workflowModelTagToWorkflowTemplate)
              .innerJoin(
                workflowModelTag,
                eq(workflowModelTagToWorkflowTemplate.workflowModelTag, workflowModelTag.id),
              )
              .where(
                and(
                  eq(
                    workflowModelTagToWorkflowTemplate.workflowTemplate,
                    sql`json_extract(${task.params}, '$.workflow')`,
                  ),
                  sql`instr(lower(${workflowModelTag.name}), lower(${keyword})) > 0`,
                ),
              ),
          ),
        ),
    /* 日期范围（#5706）：按最近活动时刻过滤，与卡片排序 / 日期分组同一列。 */
    opts?.dateFrom !== undefined && opts.dateFrom !== ""
      ? sql`${activityAt} >= ${opts.dateFrom}`
      : undefined,
    opts?.dateTo !== undefined && opts.dateTo !== ""
      ? sql`${activityAt} <= ${opts.dateTo}`
      : undefined,
  );
}

/** 列表的 ORDER BY（#5701）：
 *  - 缺省仍是队列口径 `sortOrder DESC, createdAt DESC, id DESC`（领取侧镜像，
 *    队列页 / 画布历史面板依赖它）；
 *  - 历史页传 `activityOrder` 时改用**最近活动时刻**
 *      `COALESCE(finishedAt, claimedAt, createdAt)` —— 与界面日期分组 / 「完成
 *    经过多久」同一时间列，分页 cursor（skip）也在这同一顺序上推进。
 *  两个口径都以 id 兜底，同毫秒批量写入时翻页不重不漏。 */
export function taskListOrderBy(activityOrder?: "newest" | "oldest") {
  if (activityOrder === undefined) {
    return [desc(task.priority), desc(task.sortOrder), desc(task.createdAt), desc(task.id)];
  }
  const activityAt = sql`coalesce(${task.finishedAt}, ${task.claimedAt}, ${task.createdAt})`;
  return activityOrder === "oldest"
    ? [asc(activityAt), asc(task.id)]
    : [desc(activityAt), desc(task.id)];
}
