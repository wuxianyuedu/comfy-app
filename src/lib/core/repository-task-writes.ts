/* sequential-await: 事务内顺序写入，保证 sortOrder 连续 */
/**
 * `repository-task-writes.ts` — Task 仓储的**建行**两件（#6444 从 `repository-task.ts` 拆出）。
 *
 * `createQueued`（提交侧建一行 QUEUED，同一事务里定 sortOrder）与
 * `createQueuedForShotIfNoActive`（成片重出时的「没有活跃行才建」）。两者只用 `db`
 * 与 drizzle builder，不需要 `this` —— 按既有「工厂 + 段对象」形态搬出来，
 * 类里留签名与委托（同 `repository-task-reads` 那一刀）。
 */

import { and, asc, eq, inArray } from "drizzle-orm";

import { clamp } from "~/lib/clamp";
import { task, type Task } from "~/server/db/schema";
import { parseJsonColumn, parseOptionalJsonColumn } from "~/server/db/json-columns";

import type { TaskRepoDb } from "./repository-task-impl-types";
import { firstRowRequired } from "./repository-row";

/** 段工厂产出的写侧形状：类里用 `Parameters` / `ReturnType` 反推签名并委托。 */
export type TaskWrites = ReturnType<typeof createTaskWritesSection>;

/** 建行两件的段工厂。 */
export function createTaskWritesSection(db: TaskRepoDb) {
  return {
    async createQueued(input: {
      /** 执行归属（P3 §5 ADR §6）：提交侧按 `resolveExecutorClaim()` 显式传
       *  `'inline'|'host'`；缺省 null 只服务「调用方尚未接入灰度」的兼容路径
       *  （NULL 语义归 inline 片，领取/回收两侧等价）。 */
      claimedBy?: "inline" | "host" | null;
      /** 提交时刻的 RAW 执行载荷（ADR §13-3B1 决定 1）：host 由它重建 Job，
       *  不经 workflowName 回查模板（模板改/删不影响在队任务）。 */
      execPayload?: unknown;
      negativePrompt?: string | null;
      params: unknown;
      /** 来源任务（#2483 FR-QA-09）：重绘 / 放大指回原任务，只作追溯。 */
      parentId?: string | null;
      projectId?: string | null;
      prompt: string;
      referenceImages?: unknown;
      /** 工坊镜头号（归属用；NULL = 不是按镜生成，或归属未知）。 */
      shotId?: string | null;
      type: string;
      userId: string;
      workflowName: string;
      workflowSnapshot?: unknown;
    }): Promise<Task> {
      const rows = await db
        .insert(task)
        .values({
          userId: input.userId,
          type: input.type,
          prompt: input.prompt,
          negativePrompt: input.negativePrompt ?? null,
          params: parseJsonColumn("task.params", input.params, input.userId),
          workflowName: input.workflowName,
          projectId: input.projectId ?? null,
          shotId: input.shotId ?? null,
          referenceImages: parseOptionalJsonColumn(
            "task.referenceImages",
            input.referenceImages,
            input.userId,
          ),
          workflowSnapshot: parseOptionalJsonColumn(
            "task.workflowSnapshot",
            input.workflowSnapshot,
            input.userId,
          ),
          claimedBy: input.claimedBy ?? null,
          execPayload: parseOptionalJsonColumn(
            "task.execPayload",
            input.execPayload ?? null,
            input.userId,
          ),
          parentId: input.parentId ?? null,
          status: "QUEUED",
        })
        .returning();
      return firstRowRequired(rows, "任务插入");
    },

    /**
     * 按镜头原子入队（ISSUE #4001/#4002 / #3892）：在 immediate 事务内检查同一
     * 用户+项目+镜头是否存在活动任务（`QUEUED/RUNNING`），无则插入 queued 行并返回；
     * 已存在活动任务则不写入并返回 `null`。统一各入口的“查重 + 入队”边界，避免
     * 跨入口/并发 check-then-insert 重复入队。
     */
    async createQueuedForShotIfNoActive(input: {
      claimedBy?: "inline" | "host" | null;
      execPayload?: unknown;
      negativePrompt?: string | null;
      params: unknown;
      parentId?: string | null;
      projectId: string;
      prompt: string;
      referenceImages?: unknown;
      shotId: string;
      type: string;
      userId: string;
      workflowName: string;
      workflowSnapshot?: unknown;
    }): Promise<Task | null> {
      return db.transaction(
        async (tx) => {
          const occupied = await tx
            .select({ id: task.id })
            .from(task)
            .where(
              and(
                eq(task.userId, input.userId),
                eq(task.projectId, input.projectId),
                eq(task.shotId, input.shotId),
                inArray(task.status, ["QUEUED", "RUNNING"]),
              ),
            )
            .limit(1);
          if (occupied.length > 0) {
            return null;
          }
          const rows = await tx
            .insert(task)
            .values({
              userId: input.userId,
              type: input.type,
              prompt: input.prompt,
              negativePrompt: input.negativePrompt ?? null,
              params: parseJsonColumn("task.params", input.params, input.userId),
              workflowName: input.workflowName,
              projectId: input.projectId,
              shotId: input.shotId,
              referenceImages: parseOptionalJsonColumn(
                "task.referenceImages",
                input.referenceImages,
                input.userId,
              ),
              workflowSnapshot: parseOptionalJsonColumn(
                "task.workflowSnapshot",
                input.workflowSnapshot,
                input.userId,
              ),
              claimedBy: input.claimedBy ?? null,
              execPayload: parseOptionalJsonColumn(
                "task.execPayload",
                input.execPayload ?? null,
                input.userId,
              ),
              parentId: input.parentId ?? null,
              status: "QUEUED",
            })
            .returning();
          return firstRowRequired(rows, "任务插入");
        },
        { behavior: "immediate" },
      );
    },

    /**
     * 重排排队任务：默认提前到队首；传 targetPosition（1-based）时移动到指定位置。
     * 只改 sortOrder，不动 createdAt。守卫只认 userId + QUEUED。
     */
    async reorderQueuedForUser(
      userId: string,
      id: string,
      targetPosition?: number,
    ): Promise<"moved" | "already-first" | "not-queued"> {
      const rows = await db
        .select({ id: task.id, sortOrder: task.sortOrder })
        .from(task)
        .where(and(eq(task.userId, userId), eq(task.status, "QUEUED")))
        .orderBy(asc(task.sortOrder), asc(task.createdAt), asc(task.id));
      const fromIndex = rows.findIndex((row) => row.id === id);
      if (fromIndex === -1) {
        return "not-queued";
      }
      const movedRow = rows[fromIndex];
      if (!movedRow) {
        return "not-queued";
      }
      const desired =
        targetPosition === undefined ? 0 : clamp(targetPosition - 1, 0, rows.length - 1);
      if (fromIndex === desired) {
        return "already-first";
      }

      const without = rows.filter((row) => row.id !== id);
      const prev = without[desired - 1];
      const next = without[desired];
      let nextSortOrder: number;
      if (!prev && next) {
        nextSortOrder = next.sortOrder - 1;
      } else if (prev && !next) {
        nextSortOrder = prev.sortOrder + 1;
      } else if (prev && next) {
        nextSortOrder =
          next.sortOrder - prev.sortOrder > 1
            ? prev.sortOrder + 1
            : prev.sortOrder + (next.sortOrder - prev.sortOrder) / 2;
        if (!(nextSortOrder > prev.sortOrder && nextSortOrder < next.sortOrder)) {
          // 间隙不足时整体重排，保持目标相对顺序。
          const reordered = [...without];
          reordered.splice(desired, 0, movedRow);
          await db.transaction(async (tx) => {
            for (let i = 0; i < reordered.length; i += 1) {
              const item = reordered[i];
              if (!item) {
                continue;
              }
              await tx
                .update(task)
                .set({ sortOrder: i + 1 })
                .where(
                  and(eq(task.id, item.id), eq(task.userId, userId), eq(task.status, "QUEUED")),
                );
            }
          });
          const stillQueued = await db
            .select({ id: task.id })
            .from(task)
            .where(and(eq(task.id, id), eq(task.userId, userId), eq(task.status, "QUEUED")))
            .limit(1);
          return stillQueued.length > 0 ? "moved" : "not-queued";
        }
      } else {
        nextSortOrder = movedRow.sortOrder;
      }

      const updated = await db
        .update(task)
        .set({ sortOrder: nextSortOrder })
        .where(and(eq(task.id, id), eq(task.userId, userId), eq(task.status, "QUEUED")))
        .returning({ id: task.id });
      return updated.length > 0 ? "moved" : "not-queued";
    },
  };
}
