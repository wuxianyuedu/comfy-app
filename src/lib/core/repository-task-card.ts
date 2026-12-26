/**
 * `repository-task-card.ts` — Task 列表卡的行形状与列集（Drizzle 版）
 * @module core/repository-task-card — 列表卡投影的唯一定义
 */
import "server-only";

import { task, type Task } from "~/server/db/schema";

/** 任务卡的四个重列（唯一名单）：整份工作流 / RAW 原件 / 完整 CLI 原文 / 全量
 *  日志 —— 单行可达数 MB，列表页整批拉回来只会白反序列化（#4411）。 */
/** 必须导出：`HeavyTaskColumns`（公开签名 `TaskCardRow` 的 Omit 键）从它派生，
 *  typedoc 只收「从入口可达且带 export」的符号（ISSUE #4407 / #2835）。 */
export const HEAVY_TASK_COLUMNS = [
  "execPayload",
  "logs",
  "rawCli",
  "workflowSnapshot",
] as const satisfies ReadonlyArray<keyof Task>;
/** 必须导出：它在公开签名 `TaskCardRow` 里被引用（typedoc 同 HEAVY_TASK_COLUMNS）。 */
export type HeavyTaskColumns = (typeof HEAVY_TASK_COLUMNS)[number];

/** 列表卡的行形状：`task.list` 与 `project.outputs` 的映射只需要十来个字段。 */
export type TaskCardRow = Omit<Task, HeavyTaskColumns>;

/** 任务卡列集：逐列显式点名；`satisfies` 把列名钉在 Task 键集上（#4411）。 */
export const taskCardColumns = {
  id: task.id,
  userId: task.userId,
  type: task.type,
  prompt: task.prompt,
  negativePrompt: task.negativePrompt,
  params: task.params,
  workflowName: task.workflowName,
  projectId: task.projectId,
  shotId: task.shotId,
  referenceImages: task.referenceImages,
  parentId: task.parentId,
  status: task.status,
  sortOrder: task.sortOrder,
  priority: task.priority,
  promptId: task.promptId,
  progress: task.progress,
  resultImages: task.resultImages,
  error: task.error,
  validationErrors: task.validationErrors,
  createdAt: task.createdAt,
  finishedAt: task.finishedAt,
  claimedBy: task.claimedBy,
  claimedAt: task.claimedAt,
  progressNode: task.progressNode,
} satisfies Omit<Record<keyof Task, unknown>, HeavyTaskColumns>;
