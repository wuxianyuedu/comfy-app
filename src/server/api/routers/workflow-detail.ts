/* workflow 路由的只读详情 procedures（从 workflow.ts 拆出）。
 * detail 返回库里的原始行；detailFull / subgraph 是富化后的派生视图
 * （缓存与派生逻辑在 `~/lib/comfyui/workflow-detail`，这里只做鉴权与转发）。
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { authedProcedure } from "~/server/api/trpc";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { DISK_CURRENT_TARGET_ID, workflowOriginOf } from "~/lib/workflow/workflow-list-types";
import { reimportFromSource } from "~/lib/comfyui/importSource";
import { diffWorkflowJson } from "~/lib/workflow/workflow-json-diff";
import { diffWorkflowFiles } from "~/lib/workflow/workflow-file-diff";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ParamConfigSide } from "~/lib/workflow/workflow-param-diff";
import type { WorkflowTemplate } from "~/server/db/schema";
import { buildSubgraphDetail, buildWorkflowDetailFull } from "~/lib/comfyui/workflow-detail";

/** 库行 → 对外参数对比所需的一侧配置（连线表 + IO 表 + 模式清单）。
 *
 *  只取库里**作者存的**那一份（`workflowIO` 列 + `paramMap` 列），不做 detailFull 的
 *  服务端富化：两侧都用同一份原始口径，避免「同一个 ioKey 在 self 侧显示富化名、
 *  target 侧显示 pin 名」这种自相矛盾；卡片名仍由契约表给（`buildParamEntries`），
 *  不依赖富化。`modes` 列是 JSON 文本，按权威解码读成数组。 */
function paramSideOf(row: WorkflowTemplate): ParamConfigSide {
  return {
    io: parseWorkflowIOMap(row.workflowIO),
    paramMap: row.paramMap,
    modes: parseModesJson(row.modes),
    defaultMode: row.defaultMode ?? null,
  };
}

export const workflowDetailProcedures = {
  /* GET /api/workflows/[id] —— 读 */
  detail: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const template = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
    if (!template) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Workflow not found",
      });
    }
    return { template };
  }),

  /* 两份工作流 RAW 的结构化差异（ISSUE #5339 / #5634）：服务端用
   * `diffWorkflowJson` 这一份纯函数算好稀疏结果，前端只渲染 —— 不把两份数 MB
   * 原件都送过线，也不另写一份 diff。
   *
   * 对比的**主场景是同名变体**（磁盘 / 官方 / 云端）：返回全部同名版本供页签
   * 切换；`targetId` 省略时按当前行来源挑一个最相关的默认目标：
   *   disk → official → cloud（开发版先对内置版，再对稳定版）
   *   official → cloud → disk（内置版对稳定版 / 开发版）
   *   cloud → official → disk（稳定版对内置版 / 开发版）
   * 显式 `targetId` 仍允许跨名对比（老调用点 / 手工指定）。 */
  diff: authedProcedure
    .input(z.object({ id: z.string(), targetId: z.string().optional() }))
    .query(async ({ ctx, input }) => {
      const self = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!self) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
      }
      const sameName = await workflowTemplateRepository.findSameNameForUser(ctx.user.id, self.name);
      /* 对比的是**其他来源**的同名版本（#5682）：同名磁盘行可能有多条（重复导入 /
       * 重链），同源之间互比只会得到「0 差异」的自我对比；在线行本身唯一。
       * 显式 targetId 仍允许指定任意同名行（老调用点 / 手工跨名对比）。 */
      const selfSource = workflowOriginOf(self);
      const variants = sameName
        .filter((row) => row.id !== self.id && workflowOriginOf(row) !== selfSource)
        .map((row) => ({
          id: row.id,
          name: row.name,
          source: workflowOriginOf(row),
        }));
      const byId = new Map(sameName.map((row) => [row.id, row]));
      /* 「磁盘当前内容（相对上次同步）」这一伪目标（#6314）：只读磁盘文件此刻的内容，
       * 与本行库里存的上次同步快照比，让磁盘 dirty 的工作流在点「同步」覆盖前就看清改了哪些。
       * 复用只读的 `reimportFromSource`（与 resync 同一读盘解析路，但这里不写库）。 */
      if (input.targetId === DISK_CURRENT_TARGET_ID) {
        if (selfSource !== "disk" || self.sourcePath === null || self.sourcePath === "") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "只有磁盘工作流能对比磁盘当前内容" });
        }
        const diskTarget = {
          id: DISK_CURRENT_TARGET_ID,
          name: "磁盘当前内容",
          source: "disk" as const,
        };
        const re = await reimportFromSource({
          existingTaskType: self.taskType,
          sourceChecksum: self.sourceChecksum,
          sourceMtime: self.sourceMtime,
          sourcePath: self.sourcePath,
        });
        if (re.missing === true) {
          return {
            diff: null,
            diskNote: "磁盘文件已丢失，无法对比当前改动。",
            fileDiff: null,
            target: diskTarget,
            variants,
            /* 磁盘当前内容不带作者连线 / IO（重导入恒为 null），无对外参数可比。 */
            paramConfig: { self: paramSideOf(self), target: null },
          };
        }
        if (re.update === undefined) {
          /* mtime 与库里一致（旗标过期 / 刚同步过）→ 没有可展示的改动。 */
          return {
            diff: null,
            diskNote: "磁盘内容与库中快照一致（可能刚同步过）。",
            fileDiff: null,
            target: diskTarget,
            variants,
            paramConfig: { self: paramSideOf(self), target: null },
          };
        }
        return {
          diff: diffWorkflowJson(self.rawJson, re.update.rawJson),
          diskNote: null,
          fileDiff: diffWorkflowFiles(self.rawJson, re.update.rawJson),
          target: diskTarget,
          variants,
          paramConfig: { self: paramSideOf(self), target: null },
        };
      }
      let target = input.targetId === undefined ? null : (byId.get(input.targetId) ?? null);
      if (input.targetId !== undefined && target === null) {
        /* 跨名对比也允许：目标不在同名集合里时按 id 再查一次。 */
        target = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.targetId);
      }
      if (input.targetId !== undefined && target === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "对比目标不存在" });
      }
      if (target === null && variants.length > 0) {
        /* 默认目标只看其他来源（同来源已在 variants 里排除）。 */
        const preference =
          selfSource === "disk"
            ? (["official", "cloud"] as const)
            : selfSource === "official"
              ? (["cloud", "disk"] as const)
              : (["official", "disk"] as const);
        const preferred = preference.find((source) =>
          variants.some((variant) => variant.source === source),
        );
        const defaultVariant = variants.find((variant) => variant.source === preferred);
        target = defaultVariant === undefined ? null : (byId.get(defaultVariant.id) ?? null);
      }
      if (target === null) {
        return {
          diff: null,
          diskNote: null,
          fileDiff: null,
          target: null,
          variants,
          paramConfig: { self: paramSideOf(self), target: null },
        };
      }
      return {
        target: {
          id: target.id,
          name: target.name,
          source: workflowOriginOf(target),
        },
        variants,
        diskNote: null,
        diff: diffWorkflowJson(self.rawJson, target.rawJson),
        fileDiff: diffWorkflowFiles(self.rawJson, target.rawJson),
        /* 同名变体两侧都带作者连线 / IO，可逐模式对比对外参数配置。 */
        paramConfig: { self: paramSideOf(self), target: paramSideOf(target) },
      };
    }),

  /* GET /api/workflows/[id] —— 完整派生详情（从旧的 REST GET 处理器移植：
   * rawJson 重新导入、COMBO 解析、rawView、
   * positions / groups / notes / rawNodes、来源追踪、30 秒服务端缓存）。 */
  detailFull: authedProcedure
    .input(z.object({ id: z.string(), bust: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      return buildWorkflowDetailFull(ctx.user.id, input.id, {
        bust: input.bust,
      });
    }),

  /* GET /api/workflows/[id]/subgraph —— 子图的完整派生详情
   *（从旧的 REST GET 处理器移植，需要子图的 uid）。 */
  subgraph: authedProcedure
    .input(
      z.object({
        id: z.string(),
        uid: z.string(),
        /* 宿主链前缀（`4` / `4:5`）。子图内部节点在 `positions` 列里存的是
         * `宿主:内部` 拼接键，读回时按同一口径还原；缺省为空串（顶层口径 /
         * 老客户端调用）。 */
        hostId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return buildSubgraphDetail(ctx.user.id, input.id, input.uid, input.hostId ?? "");
    }),
};
