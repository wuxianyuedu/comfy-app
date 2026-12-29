import "server-only";

import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "~/lib/db";
import { task } from "~/server/db/schema";
import {
  buildQueueSnapshot,
  type ComposeQueueEntry,
  type QueueHistoryRow,
  type QueueTaskRow,
  type WorkshopQueueStatus,
} from "~/server/workshop/queue";

async function loadActiveQueueTasks(projectId: string | null): Promise<Array<QueueTaskRow>> {
  const active = inArray(task.status, ["QUEUED", "RUNNING"]);
  return db
    .select({
      claimedAt: task.claimedAt,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      id: task.id,
      params: task.params,
      priority: task.priority,
      progress: task.progress,
      projectId: task.projectId,
      shotId: task.shotId,
      sortOrder: task.sortOrder,
      status: task.status,
      type: task.type,
      userId: task.userId,
      workflowName: task.workflowName,
    })
    .from(task)
    .where(projectId === null ? active : and(active, eq(task.projectId, projectId)));
}

async function loadRecentDurations(): Promise<Array<QueueHistoryRow>> {
  return db
    .select({
      claimedAt: task.claimedAt,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      type: task.type,
      workflowName: task.workflowName,
    })
    .from(task)
    .where(and(eq(task.status, "SUCCEEDED"), isNotNull(task.finishedAt)))
    .orderBy(desc(task.finishedAt))
    .limit(100);
}

/** 读取任务表当前队列并组装快照（合成账本由应用执行器传入）。 */
export async function loadQueueSnapshot(opts?: {
  composeTasks?: Array<ComposeQueueEntry> | undefined;
  projectId?: string | null | undefined;
}): Promise<WorkshopQueueStatus> {
  const projectId = opts?.projectId ?? null;
  const [activeTasks, history] = await Promise.all([
    loadActiveQueueTasks(projectId),
    loadRecentDurations(),
  ]);
  return buildQueueSnapshot({
    activeTasks,
    composeTasks: opts?.composeTasks,
    history,
    projectId,
  });
}
