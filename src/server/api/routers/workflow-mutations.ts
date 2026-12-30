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
import {
  hashWorkflowNoteText,
  upsertWorkflowNoteTranslation,
} from "~/lib/workflow/workflow-note-translations";
import { assertOfficialWritable, syncOfficialFirmware } from "./workflow-official-guard.server";
import path from "node:path";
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

type CreateInput = {
  defaultMode?: string | null | undefined;
  modes?: Array<string> | undefined;
  name?: string | undefined;
  raw?: unknown;
  sourcePath?: string | undefined;
  taskType?: string | undefined;
};

/** create 的统一返回形状：本地导入带来源信息，粘贴 JSON 仅落库，故 `format`/`source`/`sourcePath` 可选。 */
type CreateResult = {
  format?: unknown;
  hasPositions: boolean;
  id: string;
  name: string;
  paramMap: unknown;
  source?: "cloud" | "disk";
  sourcePath?: string | null | undefined;
  taskType: string;
  warnings?: Array<string> | undefined;
};

/** 本地导入结果对象的唯一形状（existing 早返回与新建两条出口共用，避免重复分支）。 */
function localImportResult(
  imported: { format: unknown; sourcePath?: string | null },
  row: { id: string; name: string; paramMap: unknown; taskType: string },
  warnings: Array<string> | undefined,
  positions: unknown,
): CreateResult {
  return {
    id: row.id,
    name: row.name,
    taskType: row.taskType,
    paramMap: row.paramMap,
    format: imported.format,
    ...(imported.sourcePath === undefined ? {} : { sourcePath: imported.sourcePath }),
    source: imported.sourcePath ? "disk" : "cloud",
    ...(warnings === undefined ? {} : { warnings }),
    hasPositions: !!positions,
  };
}

/** 归一化导入 modes：空数组视为未指定，defaultMode 缺省回落首个 mode。 */
function resolveImportModes(body: CreateInput): {
  defaultMode?: string | null | undefined;
  modes?: Array<string> | undefined;
} {
  const modes = Array.isArray(body.modes) && body.modes.length > 0 ? body.modes : undefined;
  const defaultMode =
    typeof body.defaultMode === "string" && body.defaultMode ? body.defaultMode : modes?.[0];
  return { defaultMode, modes };
}

/** POST /api/workflows 的「本地文件导入」分支：守卫 → 导入 → 校验和幂等 → 落库。 */
async function createLocalImport(body: CreateInput, userId: string): Promise<CreateResult> {
  const sourcePathRaw = (body.sourcePath ?? "").trim();
  let absSourcePath: string;
  try {
    absSourcePath = path.resolve(sourcePathRaw);
  } catch {
    absSourcePath = sourcePathRaw;
  }
  if (!isWithinAllowedLocalWorkflowRoot(absSourcePath)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "只允许导入 ComfyUI workflows 目录下的工作流文件",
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
    throw new TRPCError({ code: "BAD_REQUEST", message: msg || "本地文件读取失败" });
  }
  const fallbackName =
    sourcePathRaw
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.(?:json|workflow)$/i, "")
      .trim() ?? "未命名工作流";
  const name = resolveWorkflowName(body.name, fallbackName);
  /* 双击幂等：同一用户同校验和的行已存在时直接返回它，不落第二条。 */
  if (imported.sourceChecksum) {
    const existing = await workflowTemplateRepository.findBySourceChecksum(
      userId,
      imported.sourceChecksum,
    );
    if (existing) {
      return localImportResult(imported, existing, undefined, existing.positions);
    }
  }
  const { defaultMode, modes } = resolveImportModes(body);
  const tpl = await createImportedOrConflict({
    userId,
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
  return localImportResult(
    imported,
    tpl,
    imported.warnings.length ? imported.warnings : undefined,
    imported.positions,
  );
}

/** POST /api/workflows 的「粘贴 JSON」分支：与本地导入走同一条 `parseWorkflowContent` 链。 */
async function createRawImport(body: CreateInput, userId: string): Promise<CreateResult> {
  if (typeof body.raw !== "object" || body.raw === null || Array.isArray(body.raw)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "缺少工作流 JSON。请粘贴 ComfyUI「导出 (工作流格式)」的 JSON",
    });
  }
  let parsed: Awaited<ReturnType<typeof parseWorkflowContent>>;
  try {
    parsed = await parseWorkflowContent(JSON.stringify(body.raw));
  } catch (error: unknown) {
    throw new TRPCError({ code: "BAD_REQUEST", message: errorMessage(error, "工作流解析失败") });
  }
  const name = resolveWorkflowName(body.name, "未命名工作流");
  const modes = Array.isArray(body.modes) && body.modes.length > 0 ? body.modes : undefined;
  const explicitDefaultMode =
    typeof body.defaultMode === "string" && body.defaultMode ? body.defaultMode : undefined;
  const defaultMode = explicitDefaultMode ?? modes?.[0];
  const taskType = resolveImportedTaskType(defaultMode ?? String(body.taskType ?? ""));
  const tpl = await createImportedOrConflict({
    userId,
    name,
    taskType,
    rawJson: parsed.rawJson,
    positions: parsed.positions ?? undefined,
    modes,
    defaultMode,
  });
  return {
    id: tpl.id,
    name: tpl.name,
    taskType: tpl.taskType,
    paramMap: tpl.paramMap,
    ...(parsed.warnings.length ? { warnings: parsed.warnings } : {}),
    hasPositions: !!parsed.positions,
  };
}

/** 保存一条说明译文（按原文 hash upsert），随工作流行持久化并共享。 */
export const setNoteTranslationWorkflowMutation = authedProcedure
  .input(
    z.object({
      id: z.string().min(1),
      sourceText: z.string(),
      translatedText: z.string(),
      model: z.string().optional(),
      provider: z.enum(["local", "remote"]).optional(),
    }),
  )
  .mutation(async ({ ctx, input }) => {
    return workflowUpdateMutex.run(input.id, async () => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
      }
      await assertOfficialWritable(existing);
      const sourceHash = hashWorkflowNoteText(input.sourceText);
      const next = upsertWorkflowNoteTranslation(existing.noteTranslations, {
        sourceHash,
        lang: "zh-CN",
        text: input.translatedText,
        ...(input.model ? { model: input.model } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
        translatedAt: new Date().toISOString(),
      });
      const updated = await workflowTemplateRepository.update(input.id, { noteTranslations: next });
      await syncOfficialFirmware(updated);
      invalidateWorkflowDetailCache(ctx.user.id, input.id);
      return { noteTranslations: next };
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
      const sourcePathRaw = typeof input.sourcePath === "string" ? input.sourcePath.trim() : "";
      if (sourcePathRaw) {
        return createLocalImport(input, ctx.user.id);
      }
      return createRawImport(input, ctx.user.id);
    }),

  update: updateWorkflowMutation,
  delete: deleteWorkflowMutation,
  setEnabled: setEnabledWorkflowMutation,
  resync: resyncWorkflowMutation,
  updateFromJson: updateFromJsonWorkflowMutation,
  setNoteTranslation: setNoteTranslationWorkflowMutation,
};

/* 互斥锁住在 `-shared`，但 `workflow-copy` 按原路径从本文件取 —— 原样再导出。 */
export { workflowUpdateMutex } from "./workflow-mutations-shared";
