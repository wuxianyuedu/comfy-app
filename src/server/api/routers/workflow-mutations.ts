/* workflow 路由的写操作 procedures（从 workflow.ts 拆出）。
 * #6444 拆件：更新 / 恢复 / 从 JSON 更新三件住 `-update` / `-restore`，共用件住 `-shared`；
 * 本文件留新建 / 删除 / 启停三件与 `workflowMutationProcedures` 的拼装，
 * procedure 的名字与形状一字未变。 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { errorMessage } from "~/lib/error-message";
import { authedProcedure, rateLimitedProcedure } from "~/server/api/trpc";

import { workflowTemplateRepository } from "~/lib/core/repository";
import { importFromLocalPath, parseWorkflowContent } from "~/lib/comfyui/import-source";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import path from "node:path";

import { assertOfficialWritable } from "./workflow-official-guard.server";
import { isWithinAllowedLocalWorkflowRoot } from "./workflow-local-roots";

import {
  createImportedOrConflict,
  resolveImportedTaskType,
  resolveWorkflowName,
  workflowUpdateMutex,
} from "./workflow-mutations-shared";
import {
  updateFromJsonWorkflowMutation,
  resyncWorkflowMutation,
} from "./workflow-mutations-restore";
import { updateWorkflowMutation } from "./workflow-mutations-update";

/* DELETE /api/workflows/[id] —— 删除 */
export const deleteWorkflowMutation = rateLimitedProcedure
  .input(z.object({ id: z.string() }))
  .mutation(async ({ ctx, input }) => {
    /* 与 update / resync 同一把 keyed mutex（#4460）：删除要和进行中的
     * 「读 → 改 → 写」互斥，避免读到还存在的行、写回时行已被删的半态。 */
    return workflowUpdateMutex.run(input.id, async () => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Workflow not found",
        });
      }
      await assertOfficialWritable(existing);
      await workflowTemplateRepository.delete(input.id);
      return { ok: true };
    });
  });

/* 启用 / 停用（#5676）：只翻 enabled 一列，不碰 rawJson / 连线 / 模式。
 * 与 delete 同一把 keyed mutex，避免与进行中的「读 → 改 → 写」交错。 */
export const setEnabledWorkflowMutation = authedProcedure
  .input(z.object({ id: z.string().min(1), enabled: z.boolean() }))
  .mutation(async ({ ctx, input }) => {
    return workflowUpdateMutex.run(input.id, async () => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
      }
      const template = await workflowTemplateRepository.update(input.id, {
        enabled: input.enabled,
      });
      invalidateWorkflowDetailCache(ctx.user.id, input.id);
      return { ok: true, enabled: template.enabled, template };
    });
  });

export const workflowMutationProcedures = {
  /* POST /api/workflows —— 新建：create/import (API graph, RAW UI json, or local file) */
  create: authedProcedure
    .input(
      z.object({
        name: z.string().max(200).optional(),
        taskType: z.string().optional(),
        modes: z.array(z.string()).optional(),
        defaultMode: z.string().nullable().optional(),
        raw: z.unknown().optional(),
        sourcePath: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const body = input;

      // ── 本地文件导入 ──
      const sourcePathRaw = typeof body.sourcePath === "string" ? body.sourcePath.trim() : "";
      if (sourcePathRaw) {
        let absSourcePath: string;
        try {
          absSourcePath = path.resolve(sourcePathRaw);
        } catch {
          absSourcePath = sourcePathRaw;
        }
        if (!isWithinAllowedLocalWorkflowRoot(absSourcePath)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "只允许导入配置目录（LOCAL_WORKFLOWS_PATH / ComfyUI workflows）下的工作流文件",
          });
        }
        let imported;
        try {
          imported = await importFromLocalPath(absSourcePath, {
            preferredTaskType: typeof body.taskType === "string" ? body.taskType : undefined,
            defaultName: typeof body.name === "string" ? body.name : undefined,
          });
        } catch (error: unknown) {
          const msg = errorMessage(error, String(error));
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: msg || "本地文件读取失败",
          });
        }
        const fallbackName =
          sourcePathRaw
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.(?:json|workflow)$/i, "")
            .trim() ?? "未命名工作流";
        const name = resolveWorkflowName(body.name, fallbackName);
        /* 双击幂等（#5338）：本地行不再按名唯一（partial index 只约束在线行），
         * 双击重复导入的防重改由**内容校验和**承接 —— 同一用户同校验和的行
         * 已存在时直接返回它，不落第二条。 */
        if (imported.sourceChecksum) {
          const existing = await workflowTemplateRepository.findBySourceChecksum(
            ctx.user.id,
            imported.sourceChecksum,
          );
          if (existing) {
            return {
              id: existing.id,
              name: existing.name,
              taskType: existing.taskType,
              paramMap: existing.paramMap,
              format: imported.format,
              sourcePath: imported.sourcePath,
              source: imported.sourcePath ? "disk" : "cloud",
              warnings: undefined,
              hasPositions: !!existing.positions,
            };
          }
        }
        const modes = Array.isArray(body.modes) && body.modes.length > 0 ? body.modes : undefined;
        const defaultMode =
          typeof body.defaultMode === "string" && body.defaultMode ? body.defaultMode : modes?.[0];
        const tpl = await createImportedOrConflict({
          userId: ctx.user.id,
          name,
          taskType: resolveImportedTaskType(defaultMode ?? imported.taskType),
          rawJson: imported.rawJson,
          positions: imported.positions,
          sourcePath: imported.sourcePath,
          sourceChecksum: imported.sourceChecksum,
          sourceMtime: imported.sourceMtime,
          modes,
          defaultMode,
        });
        return {
          id: tpl.id,
          name: tpl.name,
          taskType: tpl.taskType,
          paramMap: tpl.paramMap,
          format: imported.format,
          sourcePath: imported.sourcePath,
          source: imported.sourcePath ? "disk" : "cloud",
          warnings: imported.warnings.length ? imported.warnings : undefined,
          hasPositions: !!imported.positions,
        };
      }

      if (typeof body.raw !== "object" || body.raw === null || Array.isArray(body.raw)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "缺少工作流 JSON。请粘贴 ComfyUI「导出 (工作流格式)」的 JSON",
        });
      }

      /* 与本地文件导入走**同一条链**（`parseWorkflowContent`）：两处各写一份
       * 「识别 → 落哪一列」的判据，迟早分叉（历史教训：一条链转 API 图、另一条
       * 不转，同一个文件从两条入口进来得到两种结果）。 */
      let parsed: Awaited<ReturnType<typeof parseWorkflowContent>>;
      try {
        parsed = await parseWorkflowContent(JSON.stringify(body.raw));
      } catch (error: unknown) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error, "工作流解析失败"),
        });
      }
      const rawJson = parsed.rawJson;
      const positions = parsed.positions;
      const warnings = [...parsed.warnings];

      const name = resolveWorkflowName(body.name, "未命名工作流");
      const modes = Array.isArray(body.modes) && body.modes.length > 0 ? body.modes : undefined;
      const explicitDefaultMode =
        typeof body.defaultMode === "string" && body.defaultMode ? body.defaultMode : undefined;
      const defaultMode = explicitDefaultMode ?? modes?.[0];
      const taskType = resolveImportedTaskType(defaultMode ?? String(body.taskType ?? ""));

      const tpl = await createImportedOrConflict({
        userId: ctx.user.id,
        name,
        taskType,
        rawJson: rawJson ?? undefined,
        positions: positions ?? undefined,
        modes,
        defaultMode,
      });
      return {
        id: tpl.id,
        name: tpl.name,
        taskType: tpl.taskType,
        paramMap: tpl.paramMap,
        warnings: warnings.length ? warnings : undefined,
        hasPositions: !!positions,
      };
    }),

  update: updateWorkflowMutation,
  delete: deleteWorkflowMutation,
  setEnabled: setEnabledWorkflowMutation,
  resync: resyncWorkflowMutation,
  updateFromJson: updateFromJsonWorkflowMutation,
};

/* 互斥锁住在 `-shared`，但 `workflow-copy` 按原路径从本文件取 —— 原样再导出。 */
export { workflowUpdateMutex } from "./workflow-mutations-shared";
