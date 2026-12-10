/* workflow 路由的**副本 / 转换类**写操作 procedures（从 workflow-mutations 按职责拆出：
 * 与 create / update / resync 放在一起会触到文件行数硬闸，见规范 §12.6）。
 *
 * 这一组的共同形态是**复制语义**：源行原地不动，另建 / 另改一条目标行 ——
 *   ① onlineCopyPreview / convertToOnline / convertToOfficial / publishToOnline
 *      —— 磁盘行另存为官方版或云端版、在线行推送到同名稳定版（同名副本预览与差异）；
 *   ② localConflicts / exportForLocalEdit —— 在线行一键转本地编辑副本（先查同名磁盘行）。
 *
 * 与主写入口共用同一把 `workflowUpdateMutex`（#4460）：副本动作和进行中的
 * 「读 → 改 → 写」必须互斥，否则会读到半截状态。
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { authedProcedure } from "~/server/api/trpc";
import { workflowTemplateRepository } from "~/lib/core/repository";
import {
  copyLocalWorkflowToOnline,
  findOnlineCopyTarget,
} from "~/lib/workflow/workflow-copy-to-online.server";
import { diffWorkflowJson } from "~/lib/workflow/workflow-json-diff";
import { saveBuiltinWorkflow } from "~/lib/workflow/builtin-workflows/store.server";
import { assertOfficialConvertAllowed } from "./workflow-official-guard.server";
import { findLocalConflicts, runExportForLocalEdit } from "./workflow-export-local-edit";

import { workflowUpdateMutex } from "./workflow-mutations";

export const workflowCopyProcedures = {
  onlineCopyPreview: authedProcedure
    .input(z.object({ id: z.string(), origin: z.enum(["official", "cloud"]) }))
    .query(async ({ ctx, input }) => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
      }
      if (existing.sourcePath === null) {
        return { target: null, diff: null };
      }
      const twin = await findOnlineCopyTarget({
        userId: ctx.user.id,
        name: existing.name,
        origin: input.origin,
      });
      if (!twin) {
        return { target: null, diff: null };
      }
      return {
        target: {
          id: twin.id,
          name: twin.name,
          origin: input.origin,
        },
        diff: diffWorkflowJson(twin.rawJson, existing.rawJson),
      };
    }),

  /* POST /api/workflows/[id]/convert-to-online —— 磁盘工作流另存为云端版（#4372 / #5394 / #5634）。
   * 复制语义：本地行**原地不动**（继续跟踪磁盘文件），同名 cloud 在线行
   * find-or-create；在线侧已有则按 #4377 的 remap 同步内容。内容以库中当前版本
   * 为准，**不重读磁盘**（rawJson 里含用户在编辑器追加的分组 / 便签 / 坐标，
   * 重读会把这些编辑丢掉；「同步」才是以文件为事实源的入口）。 */
  convertToOnline: authedProcedure
    .input(
      z.object({
        id: z.string(),
        strategy: z.enum(["overwrite", "create-new"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      /* 与 update / resync 同一把 keyed mutex（#4460）：复制与进行中的读改写
       * 互斥，避免转换与保存 / 同步并发时读到半截。 */
      return workflowUpdateMutex.run(input.id, async () => {
        const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Workflow not found",
          });
        }
        /* 已是在线（没有绑磁盘文件）时幂等返回，不写库。 */
        if (existing.sourcePath === null) {
          return { ok: true, converted: false };
        }
        const result = await copyLocalWorkflowToOnline({
          existing,
          origin: "cloud",
          strategy: input.strategy,
          userId: ctx.user.id,
        });
        return {
          ok: true,
          converted: true,
          created: result.created,
          twinId: result.twinId,
        };
      });
    }),

  /* POST /api/workflows/[id]/convert-to-official —— 磁盘工作流另存为官方版（#5394 / #5634）。
   * 与转云端同为复制语义，区别只在目标 origin=official：归到随仓库固件那类
   * 在线工作流，与用户库自建的 cloud 行在树 / 徽标 / 筛选上分开。本地行继续
   * 留在磁盘列表；官方行只是它的「内置版」快照。 */
  convertToOfficial: authedProcedure
    .input(
      z.object({
        id: z.string(),
        strategy: z.enum(["overwrite", "create-new"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      /* 官方工作流随版本库发布（#5869）：只有开发检出能把内容写进固件目录。 */
      assertOfficialConvertAllowed();
      return workflowUpdateMutex.run(input.id, async () => {
        const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
        }
        if (existing.sourcePath === null) {
          return { ok: true, converted: false };
        }
        const result = await copyLocalWorkflowToOnline({
          existing,
          origin: "official",
          strategy: input.strategy,
          userId: ctx.user.id,
        });
        /* 写回版本库固件，让这份官方版随代码发布（#5869）。写回失败时不吞异常：
         * 固件校验不过（未封装 / 性能修复丢失）就地抛，且**回滚上一步 copy 的 DB 副作用**，
         * 绝不留「DB 里有官方行、版本库却没有固件」的半态（#6298）。 */
        try {
          await saveBuiltinWorkflow({ row: result.template });
        } catch (error) {
          await result.rollback();
          throw error;
        }
        return {
          ok: true,
          converted: true,
          created: result.created,
          twinId: result.twinId,
        };
      });
    }),

  /* POST /api/workflows/[id]/publish-to-online —— 本地行推送到同名云端稳定版
   * （#5338 / #5634）。复制语义与「转为云端」共用 `copyLocalWorkflowToOnline`：
   * 本地行原地不动（继续跟踪磁盘），同名 **cloud** 在线行 find-or-create；
   * 已有则按 #4377 的 remap 同步内容（消失端口摘线并上报），没有则新建并逐字
   * 拷贝封装底稿。官方行不是这条动作的目标：同名 official 存在时照样新建
   * cloud 行，两种在线形态各管各的。 */
  publishToOnline: authedProcedure
    .input(
      z.object({
        id: z.string(),
        strategy: z.enum(["overwrite", "create-new"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return workflowUpdateMutex.run(input.id, async () => {
        const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
        }
        if (existing.sourcePath === null) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "在线工作流本身就是稳定版，无需推送；本地工作流才有「推送到在线」",
          });
        }
        const result = await copyLocalWorkflowToOnline({
          existing,
          origin: "cloud",
          strategy: input.strategy,
          userId: ctx.user.id,
        });
        return {
          created: result.created,
          twinId: result.twinId,
          template: result.template,
          ...(result.broken === undefined
            ? {}
            : { broken: result.broken, droppedIOKeys: result.droppedIOKeys ?? [] }),
        };
      });
    }),

  /* POST /api/workflows/[id]/export-for-local-edit —— 在线行一键转本地编辑副本
   * （#5341）。复制语义：在线行原地不动；把 rawJson 写为 ComfyUI 用户工作流目录
   * 里的文件（ComfyAPP- 前缀命名，§5.7），再按导入链登记 sourcePath / 校验和 /
   * mtime。此后 ComfyUI 里编辑 → diskDirty → 「↻ 同步」→「推送到在线」回写稳定版。
   * 封装底稿（paramMap / workflowIO / 模式）逐字拷贝自在线行；模型标签不拷。
   * 同名磁盘行先返回差异，默认不覆盖；仅显式 `overwrite` 覆盖既有本地行，
   * `rename` 另存为唯一新名，不无脑产生第二条同名磁盘行（ISSUE #5659）。 */
  /** 转本地前查同名冲突（ISSUE #5659）：本地磁盘行（sourcePath 非空）同名、
   *  排除自己；返回每条的既有本地行 + 与转本地来源的配置差异，给差异窗口过目。 */
  localConflicts: authedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => findLocalConflicts(ctx.user.id, input.id)),

  exportForLocalEdit: authedProcedure
    .input(
      z.object({
        id: z.string(),
        /** 转本地冲突处理（ISSUE #5659）：缺省 `block`——有同名本地行就拒绝，
         *  不无脑重复落盘；`overwrite` 覆盖既有本地行；`rename` 另存为唯一新名。 */
        mode: z.enum(["block", "overwrite", "rename"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      workflowUpdateMutex.run(input.id, () =>
        runExportForLocalEdit({
          id: input.id,
          mode: input.mode,
          userId: ctx.user.id,
        }),
      ),
    ),
};
