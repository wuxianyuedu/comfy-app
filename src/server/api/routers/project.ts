import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, authedProcedure, rateLimitedProcedure } from "~/server/api/trpc";
import { projectRepository, taskRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import {
  EMPTY_WORKFLOW_DEFAULTS,
  mergeWorkflowDefaults,
  normalizeProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";
import { logger } from "~/lib/core/logger";
import {
  DEFAULT_FILM_OUTPUT_SPEC,
  mergeFilmOutputSpec,
  normalizeFilmOutputSpec,
} from "~/lib/film/film-output";
import { asRecord } from "~/lib/is-record";
import { deleteProjectCascade } from "~/server/project/delete-project-cascade";

export const projectRouter = createTRPCRouter({
  /* GET /api/projects —— 读 */
  list: authedProcedure
    .input(
      z
        .object({
          offset: z.number().int().min(0).optional(),
          take: z.number().int().min(1).max(2000).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const rows = await projectRepository.listByUser(ctx.user.id);
      /* 容量保护：单用户项目数通常有限，仍加上上限避免异常数据放大响应。 */
      const take = input?.take ?? 500;
      const offset = input?.offset ?? 0;
      const items = rows.slice(offset, offset + take);
      return {
        items,
        total: rows.length,
        hasMore: offset + items.length < rows.length,
      };
    }),
  /* POST /api/projects —— 新建：upsert (client-generated id) */
  upsert: authedProcedure
    .input(
      z.object({
        /* 键名与其余端点统一为 projectId（#4049）；值仍是客户端生成的 proj_* id。 */
        projectId: z.string().min(1),
        name: z.string().min(1),
        // React Flow 节点/边 JSON,形状由前端持有;仓储层入参即 unknown,收口校验由调用方保证。
        nodes: z.unknown().optional(),
        edges: z.unknown().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      /* 归属判定（台账 A3 同族，此前漏网）：`projectId` 由客户端生成、随自动保存一起送上来，而仓储 update 只按 `id`
       * 定位行 —— 别人把项目 id 抄进请求就能覆盖对方的 `name/nodes/edges`。与 `get`/`patch` 同口径：
       * 不存在→建（落我名下）、归我→覆盖、不归我→FORBIDDEN 一行不改。前端只是「尽力而为的镜像」
       * （localStorage 才是事实源），被拒后本地不受影响，所以必须留一行日志（硬规则 4）。 */
      const existing = await projectRepository.findById(input.projectId);
      if (existing && existing.userId !== ctx.user.id) {
        logger.warn(
          `[project.upsert] 拒绝覆盖他人项目：projectId=${input.projectId} 归属=${existing.userId} 请求方=${ctx.user.id}`,
        );
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "该项目 id 已属于其他用户，不能覆盖",
        });
      }
      return projectRepository.upsertForUser(ctx.user.id, {
        id: input.projectId,
        name: input.name,
        nodes: input.nodes,
        edges: input.edges,
      });
    }),
  /* GET /api/projects/[id] —— 读 */
  get: authedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    const project = await projectRepository.findById(input.projectId);
    if (project?.userId !== ctx.user.id) {
      throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
    }
    return project;
  }),

  /* PATCH /api/projects/[id] —— 局部更新 */
  patch: authedProcedure
    .input(
      z.object({
        projectId: z.string(),
        /* 与 upsert 的 name 同一松紧（#4049）：不允许把名字改成空串。 */
        name: z.string().min(1).optional(),
        nodes: z.unknown().optional(),
        edges: z.unknown().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await projectRepository.findById(input.projectId);
      if (existing?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) {
        patch["name"] = input.name;
      }
      if (input.nodes !== undefined) {
        patch["nodes"] = input.nodes;
      }
      if (input.edges !== undefined) {
        patch["edges"] = input.edges;
      }
      return projectRepository.update(input.projectId, patch);
    }),

  /* DELETE /api/projects/[id] —— 删除（级联收口，ISSUE #4737）：连 production /
   * 工坊会话 / 成片 / 任务行与磁盘产物一起清，不再留孤儿。他人 / 不存在的项目
   * 一行不动并回 NOT_FOUND，调用方据此区分是否真的删除成功。 */
  delete: rateLimitedProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const deleted = await deleteProjectCascade(ctx.user.id, input.projectId);
      if (!deleted) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      return { ok: true };
    }),

  /* 项目级默认工作流（图像 / 视频 / 对口型 / TTS）—— run.start 未显式传时按它回落。 */
  workflowDefaults: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const project = await projectRepository.findById(input.projectId);
      if (project?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
      return {
        defaults: row
          ? normalizeProjectWorkflowDefaults(row.workflowDefaults)
          : { ...EMPTY_WORKFLOW_DEFAULTS },
      };
    }),

  setWorkflowDefaults: authedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        imageWorkflowId: z.string().max(100).optional(),
        videoWorkflowId: z.string().max(100).optional(),
        lipSyncWorkflowId: z.string().max(100).optional(),
        ttsWorkflowId: z.string().max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [project, existing] = await Promise.all([
        projectRepository.findById(input.projectId),
        productionRepository.getForUser(ctx.user.id, input.projectId),
      ]);
      if (project?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const current = existing
        ? normalizeProjectWorkflowDefaults(existing.workflowDefaults)
        : { ...EMPTY_WORKFLOW_DEFAULTS };
      const defaults = mergeWorkflowDefaults(current, {
        ...(input.imageWorkflowId === undefined ? {} : { imageWorkflowId: input.imageWorkflowId }),
        ...(input.lipSyncWorkflowId === undefined
          ? {}
          : { lipSyncWorkflowId: input.lipSyncWorkflowId }),
        ...(input.ttsWorkflowId === undefined ? {} : { ttsWorkflowId: input.ttsWorkflowId }),
        ...(input.videoWorkflowId === undefined ? {} : { videoWorkflowId: input.videoWorkflowId }),
      });
      await productionRepository.upsertForUser(ctx.user.id, {
        id: input.projectId,
        workflowDefaults: defaults,
      });
      return { defaults };
    }),

  /* 项目级成片规格（比例 / 清晰度 / 输出帧率）—— 建片与自主 run 缺省取它。 */
  filmOutput: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const project = await projectRepository.findById(input.projectId);
      if (project?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
      return {
        output: row ? normalizeFilmOutputSpec(row.output) : { ...DEFAULT_FILM_OUTPUT_SPEC },
      };
    }),

  setFilmOutput: authedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        clarity: z.string().max(32).optional(),
        fps: z.number().int().min(1).max(120).optional(),
        ratio: z.string().max(32).optional(),
        upscaleToTarget: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [project, existing] = await Promise.all([
        projectRepository.findById(input.projectId),
        productionRepository.getForUser(ctx.user.id, input.projectId),
      ]);
      if (project?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const current = existing
        ? normalizeFilmOutputSpec(existing.output)
        : { ...DEFAULT_FILM_OUTPUT_SPEC };
      const output = mergeFilmOutputSpec(current, {
        ...(input.clarity === undefined ? {} : { clarity: input.clarity }),
        ...(input.fps === undefined ? {} : { fps: input.fps }),
        ...(input.ratio === undefined ? {} : { ratio: input.ratio }),
        ...(input.upscaleToTarget === undefined ? {} : { upscaleToTarget: input.upscaleToTarget }),
      });
      await productionRepository.upsertForUser(ctx.user.id, {
        id: input.projectId,
        output,
      });
      return { output };
    }),

  /* GET /api/projects/[id]/outputs —— 读 */
  outputs: authedProcedure
    .input(
      z.object({
        projectId: z.string(),
        /* 容量保护：避免一次返回过大的输出集合。 */
        offset: z.number().int().min(0).optional().default(0),
        take: z.number().int().min(1).max(2000).optional().default(500),
      }),
    )
    .query(async ({ ctx, input }) => {
      const project = await projectRepository.findById(input.projectId);
      if (project?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const [total, tasks] = await Promise.all([
        taskRepository.countByUser(ctx.user.id, { projectId: input.projectId }),
        taskRepository.findByProjectIdWithImages(input.projectId, {
          take: input.offset + input.take,
        }),
      ]);
      const limited = tasks.slice(input.offset, input.offset + input.take);
      const outputs = limited.map((task) => {
        // params 是任务表的 JSON 列:非对象(标量)时所有属性读取均为 undefined,与原
        // `(task.params ?? {}) as Record<string, any>` 的读取结果一致。
        const rawParams: unknown = task.params;
        const params: Record<string, unknown> = asRecord(rawParams) ?? {};
        return {
          id: task.id,
          type: task.type,
          status: task.status,
          workflowName: task.workflowName,
          prompt: task.prompt,
          negativePrompt: task.negativePrompt,
          seed:
            typeof params["seed"] === "number" || typeof params["seed"] === "string"
              ? String(params["seed"])
              : null,
          size: typeof params["size"] === "string" ? params["size"] : null,
          sampler: params["sampler"] ?? null,
          steps: params["steps"] ?? null,
          cfg: params["cfg"] ?? null,
          checkpoint: params["checkpoint"] ?? null,
          /* 引擎写入的是 string 列表；非字符串数组（损坏行）按空处理，不再原样透传。 */
          referenceImages:
            Array.isArray(task.referenceImages) &&
            task.referenceImages.every((img) => typeof img === "string")
              ? task.referenceImages
              : [],
          parentId: task.parentId ?? null,
          createdAt: task.createdAt,
          images: task.images.map((img) => ({
            id: img.id,
            localPath: img.localPath,
            mediaType: img.mediaType,
            seed: img.seed,
            width: img.width,
            height: img.height,
            isCover: img.isCover,
          })),
        };
      });
      return {
        outputs,
        total,
        hasMore: input.offset + limited.length < total,
      };
    }),
});
