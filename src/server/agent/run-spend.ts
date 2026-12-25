/**
 * run 花费账本的数据库取数面：按项目读任务行耗时，交给纯函数 `refreshRunSpend` 归集。
 * 仅服务端执行；与 task 表只发生只读查询。
 */
import "server-only";

import { eq } from "drizzle-orm";

import { db } from "~/lib/db";
import { task } from "~/server/db/schema";
import type { ProductionRun } from "~/lib/production/run-types";
import { refreshRunSpend, type RunSpendTaskRow } from "~/lib/production/run-spend";

export async function readProjectSpendTasks(projectId: string): Promise<Array<RunSpendTaskRow>> {
  return db
    .select({
      claimedAt: task.claimedAt,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      id: task.id,
      status: task.status,
    })
    .from(task)
    .where(eq(task.projectId, projectId));
}

/**
 * 从任务行刷新 run 的累计花费；`actionCompleted` 表示刚结束一个付费动作（只影响
 * 平均每动作成本的分母，不会重复计入任务——归集本身按记账起点重算，幂等）。
 */
export async function syncRunSpend(
  projectId: string,
  run: ProductionRun,
  opts: { actionCompleted?: boolean } = {},
): Promise<ProductionRun> {
  if (run.spend.startedAt === "") {
    return run;
  }
  const tasks = await readProjectSpendTasks(projectId);
  return { ...run, spend: refreshRunSpend(run.spend, tasks, opts) };
}
