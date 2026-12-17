/**
 * `character-library-generation.ts` — 角色库路由的**生成与对账** procedure（#6444 拆件）。
 *
 * 批量生图、对账回写、质量评分与「重生成有问题的立绘」。共用 `enqueueCharacters`
 * 入队链与质量判定，方向单一（只被主 router 展开合并）。
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { characterProfileRepository, taskRepository } from "~/lib/core/repository";
import { copyIntoCharacterStore, readArtifactBytes } from "~/lib/character/character-store";
import {
  needsRegeneration,
  PORTRAIT_REGENERATE_THRESHOLD,
  scorePortraitPng,
} from "~/lib/character/quality-check";
import { prepareWorkflowRun } from "~/lib/workshop/workflow-run.server";
import { hasExecutableWorkflow } from "~/lib/comfyui/execution-shape";
import { authedProcedure } from "~/server/api/trpc";
import {
  MAX_ENQUEUE_PER_CALL,
  MAX_PORTRAIT_CANDIDATES,
  enqueueCharacters,
  normalizePortraits,
} from "./character-library-helpers";

/** 生成与对账那一组 procedure，由主 router 展开合并。 */
export const characterLibraryGenerationProcedures = {
  /**
   * 批量生图：给（选中的 / 全部待生成的）角色逐个入队一个生图任务。
   * 工作流来自工作流库（如 minimax_h3_image）；入参封装与工坊批量同一条链
   * （prepareWorkflowRun + buildWorkflowRunParams），提示词由角色描述折算。
   * 显式点名 ids 时允许对已就绪角色重跑（新候选）；自动模式只取 draft / failed。
   */
  enqueueGeneration: authedProcedure
    .input(
      z.object({
        workflowId: z.string().min(1),
        ids: z.array(z.string()).max(1000).optional(),
        limit: z.number().int().min(1).max(MAX_ENQUEUE_PER_CALL).optional().default(50),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const runCtx = await prepareWorkflowRun(ctx.user.id, input.workflowId);
      if (runCtx === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "工作流不存在" });
      }
      if (!hasExecutableWorkflow(runCtx.tpl)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "工作流没有可执行内容（rawJson 为空）：请重新导入该工作流",
        });
      }

      let targets;
      if (input.ids !== undefined && input.ids.length > 0) {
        const picked = await characterProfileRepository.findOwnedByIds(input.ids, ctx.user.id);
        targets = picked.filter((row) => row.status !== "generating");
      } else {
        const [draft, failed] = await Promise.all([
          characterProfileRepository.listByStatus(ctx.user.id, "draft"),
          characterProfileRepository.listByStatus(ctx.user.id, "failed"),
        ]);
        targets = [...draft, ...failed].slice(0, input.limit);
      }

      const enqueued = await enqueueCharacters(targets, runCtx, ctx.user.id);
      return { enqueued, workflowName: runCtx.tpl.name };
    }),

  /**
   * 生成结果对账：扫描「生成中」的角色，按任务终态回写——
   * SUCCEEDED → 产物复制进角色目录、立绘入候选列表（最新在前）、状态 ready；
   * FAILED / CANCELED / 任务丢失 → 状态 failed（保留原立绘）。
   * 由界面在存在生成中角色时轮询；也可手动触发。
   */
  syncGeneration: authedProcedure.mutation(async ({ ctx }) => {
    const generating = await characterProfileRepository.listByStatus(ctx.user.id, "generating");
    /* 批量窄投影一趟取回（#5149）；回写仍逐行串行——复制成功才落库，
     * SQLite 单写者下并行无收益。 */
    const taskIds = generating.flatMap((character) =>
      character.taskId === null ? [] : [character.taskId],
    );
    const tasks = await taskRepository.findByIdsWithImages(taskIds);
    const byId = new Map(tasks.map((row) => [row.id, row]));
    let ready = 0;
    let failed = 0;
    let pending = 0;
    for (const character of generating) {
      const task = character.taskId === null ? null : (byId.get(character.taskId) ?? null);
      if (
        task === null ||
        task.status === "FAILED" ||
        task.status === "CANCELLED" ||
        (task.status === "SUCCEEDED" && task.images.length === 0)
      ) {
        // oxlint-disable-next-line no-await-in-loop -- 对账逐行回写，SQLite 单写者并行无收益
        await characterProfileRepository.markFailed(character.id, ctx.user.id, character.taskId);
        failed += 1;
        continue;
      }
      if (task.status !== "SUCCEEDED") {
        pending += 1;
        continue;
      }
      const image = task.images[0];
      if (image === undefined) {
        pending += 1;
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 复制成功才回写，顺序依赖
      const storedUrl = await copyIntoCharacterStore(image.localPath, character.id);
      if (storedUrl === null) {
        // oxlint-disable-next-line no-await-in-loop -- 与上面的复制同一条串行链
        await characterProfileRepository.markFailed(character.id, ctx.user.id, character.taskId);
        failed += 1;
        continue;
      }
      const portraits = normalizePortraits(character.portraits);
      const nextPortraits = [
        { url: storedUrl, createdAt: Date.now(), taskId: task.id },
        ...portraits.filter((entry) => entry.url !== storedUrl),
      ].slice(0, MAX_PORTRAIT_CANDIDATES);
      // oxlint-disable-next-line no-await-in-loop -- 与上面的复制同一条串行链
      await characterProfileRepository.markReady(character.id, ctx.user.id, {
        portraitUrl: storedUrl,
        portraits: nextPortraits,
        width: image.width,
        height: image.height,
        params: task.params,
        taskId: task.id,
      });
      ready += 1;
    }
    return { ready, failed, pending, scanned: generating.length };
  }),

  /**
   * 质量打分（单张）：对角色的当前立绘做**确定性**质量检查（纯色 / 空白 /
   * 低分辨率 / 文件异常等规则，见 `~/lib/character/quality-check`），分数与
   * 问题清单落库。打分不依赖外部模型，同一张图结果恒定。
   */
  scoreQuality: authedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
      }
      if (row.status !== "ready" || row.portraitUrl === null || row.portraitUrl === "") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "该角色还没有已生成的立绘可打分" });
      }
      const file = await readArtifactBytes(row.portraitUrl);
      if (file === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "立绘文件不存在（可能已被清理）" });
      }
      const quality = scorePortraitPng(file);
      await characterProfileRepository.updateQuality(
        row.id,
        ctx.user.id,
        quality.score,
        quality.issues,
      );
      return {
        id: row.id,
        name: row.name,
        score: quality.score,
        issues: quality.issues,
        metrics: quality.metrics,
        needsRegeneration: needsRegeneration(quality),
      };
    }),

  /**
   * 质量打分（批量）：**依次**给每张已就绪立绘打分并落库，返回低于阈值的
   * 「有问题」清单（需要重新生成的候选）。
   */
  scoreAllQuality: authedProcedure.mutation(async ({ ctx }) => {
    const rows = await characterProfileRepository.listReadyWithPortraits(ctx.user.id);
    const flagged: Array<{ id: string; issues: Array<string>; name: string; score: number }> = [];
    let scored = 0;
    let unscored = 0;
    for (const row of rows) {
      if (row.portraitUrl === null || row.portraitUrl === "") {
        unscored += 1;
        continue;
      }
      /* 逐张读文件 → 打分 → 落库：一张失败不影响其余（部分成功语义）。 */
      // oxlint-disable-next-line no-await-in-loop -- 逐张打分落库，SQLite 单写者并行无收益
      const file = await readArtifactBytes(row.portraitUrl);
      if (file === null) {
        unscored += 1;
        continue;
      }
      const quality = scorePortraitPng(file);
      // oxlint-disable-next-line no-await-in-loop -- 与上面的读取同一条串行链
      await characterProfileRepository.updateQuality(
        row.id,
        ctx.user.id,
        quality.score,
        quality.issues,
      );
      scored += 1;
      if (needsRegeneration(quality)) {
        flagged.push({ id: row.id, issues: quality.issues, name: row.name, score: quality.score });
      }
    }
    return { scored, unscored, flagged, threshold: PORTRAIT_REGENERATE_THRESHOLD };
  }),

  /**
   * 重新生成有问题的立绘：把质量分低于阈值的就绪角色退回待生成，并按
   * 「批量生图」同一条链重新入队（旧立绘保留为候选，不先删）。
   */
  regenerateFlagged: authedProcedure
    .input(
      z.object({
        workflowId: z.string().min(1),
        minScore: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .default(PORTRAIT_REGENERATE_THRESHOLD),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const runCtx = await prepareWorkflowRun(ctx.user.id, input.workflowId);
      if (runCtx === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "工作流不存在" });
      }
      if (!hasExecutableWorkflow(runCtx.tpl)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "工作流没有可执行内容（rawJson 为空）：请重新导入该工作流",
        });
      }
      const flagged = await characterProfileRepository.listFlaggedLowQuality(
        ctx.user.id,
        input.minScore,
      );
      if (flagged.length === 0) {
        return { regenerated: 0, flagged: 0, workflowName: runCtx.tpl.name };
      }
      for (const row of flagged) {
        // oxlint-disable-next-line no-await-in-loop -- 逐行退档，SQLite 单写者并行无收益
        await characterProfileRepository.resetToDraft(row.id, ctx.user.id);
      }
      const regenerated = await enqueueCharacters(flagged, runCtx, ctx.user.id);
      return { regenerated, flagged: flagged.length, workflowName: runCtx.tpl.name };
    }),
};
