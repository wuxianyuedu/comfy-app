/* workflow 路由的写操作 procedures（从 workflow.ts 拆出）。
 * #6444 拆件：更新 / 恢复 / 从 JSON 更新三件住 `-update` / `-restore`，共用件住 `-shared`；
 * 本文件留新建 / 删除 / 启停三件与 `workflowMutationProcedures` 的拼装，
 * procedure 的名字与形状一字未变。 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { db } from "~/lib/db";
import { errorMessage } from "~/lib/error-message";
import { authedProcedure } from "~/server/api/trpc";

import {
  workflowTemplateRepository,
  workflowTemplateVersionRepository,
} from "~/lib/core/repository";
import { parseWorkflowContent, reimportFromSource } from "~/lib/comfyui/import-source";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import { remapForUpdate } from "~/lib/workflow/workflow-update-remap";
import { parseJsonColumn, parseNullableJsonColumn } from "~/server/db/json-columns";
import { WORKFLOW_VERSION_LIMIT } from "~/lib/workflow/workflow-version";

import { assertOfficialWritable, syncOfficialFirmware } from "./workflow-official-guard.server";
import { workflowUpdateMutex } from "./workflow-mutations-shared";

/* POST /api/workflows/[id]/resync —— 新建 */
export const resyncWorkflowMutation = authedProcedure
  .input(z.object({ id: z.string() }))
  .mutation(async ({ ctx, input }) => {
    const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
    if (!existing) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Workflow not found",
      });
    }
    /* 慢 IO（读磁盘 / checksum 比对）留在锁外（#4460）：锁内只做「重读 →
     * remap → 落库」这一段纯内存 + 单行写的短临界区。 */
    const result = await reimportFromSource({
      sourcePath: existing.sourcePath ?? "",
      sourceMtime: existing.sourceMtime,
      sourceChecksum: existing.sourceChecksum,
      existingTaskType: existing.taskType,
    });
    if (result.missing === true) {
      return { missing: true };
    }
    if (result.unchanged === true) {
      return { unchanged: true };
    }
    const update = result.update;
    if (!update) {
      return { unchanged: true };
    }
    /* 与 update 同一把 keyed mutex（#4460）：并发保存参数（update）改过的
     * paramMap / workflowIO 必须在这里**重读**后再做连线保持 —— 用锁外那次旧
     * 读数算 remap 会把刚保存的配置覆盖回旧值（丢更新）。 */
    return workflowUpdateMutex.run(input.id, async () => {
      const latest = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!latest) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Workflow not found",
        });
      }
      /* 把重新导入的内容落回模板；作者的 IO 连线尽量保持（新版本里仍存在的
       * 端口原样保留），消失的摘除并随响应上报（#4377）。 */
      const remap = remapForUpdate({
        paramMap: latest.paramMap,
        workflowIO: latest.workflowIO,
        oldRawJson: latest.rawJson,
        newRawJson: update.rawJson,
      });
      /* 覆盖前把「被顶掉的这一版」留一份（#6355）：同步是磁盘内容单向盖过来，
       * 盖完旧版就没有第二个地方留着 —— 用户在 ComfyUI 里改坏了文件、或同步后
       * 才发现新版本跑不通时，这是唯一的回头路。快照与落库在同一个事务里，
       * 不会出现「新版写进去了、旧版没留住」的半态。 */
      const updated = await db.transaction(async (tx) => {
        await workflowTemplateVersionRepository.snapshot(
          latest,
          "resync",
          WORKFLOW_VERSION_LIMIT,
          tx,
        );
        return workflowTemplateRepository.update(
          latest.id,
          {
            ...resyncJsonPatch(latest.id, latest, update, remap),
            sourceMtime: update.sourceMtime,
            sourceChecksum: update.sourceChecksum,
            taskType: update.taskType,
          },
          tx,
        );
      });
      /* 详情缓存的 TTL 是 30s：不清的话用户点完「同步」再进详情还是旧内容，
       * 而磁盘标记已经翻回「无更新」—— 那是最难解释的一种自相矛盾。
       * （这是**唯一**会写回磁盘内容的入口，缓存失效也就只在这一处需要。） */
      invalidateWorkflowDetailCache(ctx.user.id, latest.id);
      return {
        updated: true,
        broken: remap.broken,
        droppedIOKeys: remap.droppedIOKeys,
        template: updated,
      };
    });
  });

/* POST /api/workflows/[id]/update-from-json —— 在线工作流从新 JSON 更新（#4377）。
 * 仅用于**在线**工作流（无磁盘跟踪）：本地工作流的更新入口是「同步」。
 * 更新时作者的 IO 连线尽量保持（新图里仍存在的端口原样保留），新图里
 * 消失的端口摘除并随响应上报，由前端提示重新配置。 */
export const updateFromJsonWorkflowMutation = authedProcedure
  .input(z.object({ id: z.string(), raw: z.unknown() }))
  .mutation(async ({ ctx, input }) => {
    /* 解析留在锁外：只吃本次入参、与库内现状无关（#4460）。 */
    let parsed: Awaited<ReturnType<typeof parseWorkflowContent>>;
    try {
      parsed = await parseWorkflowContent(JSON.stringify(input.raw ?? null));
    } catch (error: unknown) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: errorMessage(error, "工作流解析失败"),
      });
    }
    /* 与 update 同一把 keyed mutex（#4460）：连线的「重读 existing → remap →
     * 落库」和并发保存参数（update）是同一格读改写，不持锁会用旧读数把刚
     * 保存的数据覆盖回旧值（丢更新）。 */
    return workflowUpdateMutex.run(input.id, async () => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Workflow not found",
        });
      }
      if (existing.sourcePath !== null) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "本地工作流请用「同步」从磁盘更新；从 JSON 更新仅用于在线工作流",
        });
      }
      await assertOfficialWritable(existing);
      /* 连线保持：新图里仍存在的端口原样保留，消失的摘除并上报（#4377）。 */
      const remap = remapForUpdate({
        paramMap: existing.paramMap,
        workflowIO: existing.workflowIO,
        oldRawJson: existing.rawJson,
        newRawJson: parsed.rawJson,
      });
      /* 与 resync 同一口径：贴新 JSON 也是单向覆盖，覆盖前留一份旧版（#6355）。 */
      const updated = await db.transaction(async (tx) => {
        await workflowTemplateVersionRepository.snapshot(
          existing,
          "update-json",
          WORKFLOW_VERSION_LIMIT,
          tx,
        );
        return workflowTemplateRepository.update(
          existing.id,
          {
            rawJson: parseJsonColumn("workflowTemplate.rawJson", parsed.rawJson, existing.id),
            paramMap: parseJsonColumn("workflowTemplate.paramMap", remap.paramMap, existing.id),
            workflowIO: parseNullableJsonColumn(
              "workflowTemplate.workflowIO",
              remap.workflowIO,
              existing.id,
            ),
          },
          tx,
        );
      });
      invalidateWorkflowDetailCache(ctx.user.id, existing.id);
      await syncOfficialFirmware(updated);
      return {
        updated: true,
        broken: remap.broken,
        droppedIOKeys: remap.droppedIOKeys,
        template: updated,
      };
    });
  });

function resyncJsonPatch(
  id: string,
  latest: { positions: Record<string, unknown> | null },
  update: {
    positions: Record<string, [number, number]> | null;
    rawJson: Record<string, unknown>;
  },
  remap: { paramMap: unknown; workflowIO: unknown },
) {
  return {
    rawJson: parseJsonColumn("workflowTemplate.rawJson", update.rawJson, id),
    paramMap: parseJsonColumn("workflowTemplate.paramMap", remap.paramMap, id),
    workflowIO: parseNullableJsonColumn("workflowTemplate.workflowIO", remap.workflowIO, id),
    positions: parseNullableJsonColumn(
      "workflowTemplate.positions",
      update.positions ?? latest.positions,
      id,
    ),
  };
}
