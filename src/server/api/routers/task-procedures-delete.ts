/* task 路由的**删除**那一格（从 `task.ts` 拆出：原文件已过推荐规模 500 行，不得再增长）。
 *
 * 删除 = 删库行 + 清磁盘。两件事的口径各只有一处：
 *   · 目录来自库里的 `localPath`（`taskDirFromLocalPath`，与落盘侧同一套布局）；
 *   · 没有 `TaskImage` 行时按 taskId 在产物根里反查（`taskOutputDirsByTaskId`）——
 *     「产物已落盘、终态还没写库就被取消」的任务正是这一形，它的目录没有任何行
 *     指向，不反查就是永久孤儿。
 * 越界的坏形状由那两条判据自己返回 null / 空清单，处置留在这一层（只删库行 + 记 warn），
 * 从不把产物根之外的路径交给 `fs.rm`。 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { rateLimitedProcedure } from "~/server/api/trpc";
import { taskRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { errorMessage } from "~/lib/error-message";
import { taskDirFromLocalPath, taskOutputDirsByTaskId } from "~/lib/media/output-paths";
import { isTerminalTaskStatus } from "~/lib/task-state";

export const taskDeleteProcedures = {
  /* DELETE /api/tasks/[id] —— 删除：delete task + its generated files on disk */
  delete: rateLimitedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const task = await taskRepository.findByIdWithImages(input.id);
      if (task?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "任务不存在" });
      }
      if (!isTerminalTaskStatus(task.status)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "任务正在排队/执行中，请先取消",
        });
      }
      const fsPromises = await import("node:fs/promises");
      /* 产物目录从库里的 `localPath` 反推，与落盘侧同源（旧写法两处各拼一遍，
       * 一条漏掉项目子层、一条把 `/api/generated` 解析成 `public/api/generated`，
       * 都被 `.catch(() => undefined)` 吞掉 → 磁盘只涨不删、日志空白）。解析不出
       * 或越界时只删库行并记原因，不把根外路径交给 rm。 */
      const dir = taskDirFromLocalPath(task.images[0]?.localPath);
      /* 没有 TaskImage 行时按 taskId 反查兜底：任务在「产物已落盘、终态还没写进库」
       * 的窗口里被取消（或被对侧收口），目录留在盘上却没有任何行指向它。 */
      const dirs = dir === null ? taskOutputDirsByTaskId(input.id) : [dir];
      /* 先删库行、后清磁盘：原先先 rm（fire-and-forget）再删行，一旦删行失败，
       * 行还指向已不存在的目录（封面/视频 404 且不可恢复）。先删行则失败即止、
       * 文件保留；行删掉之后磁盘清理失败最多留孤儿文件，可再清。 */
      await taskRepository.delete(input.id);
      if (dirs.length === 0) {
        if (dir === null && task.images.length > 0) {
          logger.warn(
            `[task.delete] 产物目录越界，只删库行不动磁盘：taskId=${input.id} projectId=${task.projectId}`,
          );
        }
      } else {
        for (const target of dirs) {
          fsPromises.rm(target, { recursive: true, force: true }).catch((error: unknown) => {
            logger.warn(
              `[task.delete] 产物目录没删掉（库行已删）：${target} — ${errorMessage(error, String(error))}`,
            );
          });
        }
      }
      return { ok: true };
    }),
};
