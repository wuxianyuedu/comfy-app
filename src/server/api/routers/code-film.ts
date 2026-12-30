/**
 * 代码驱动影片（CodeFilm）API。
 *
 * P0 的三个无副作用口：编译预览、静态校验、合同→镜头预览（合同层可独立验证）。
 * P1 追加三个有副作用口：generate（LLM 编译合同）、render（落库 + 逐镜入队）、
 * status（逐镜任务状态）。入队走 orchestrator，复用 task 表单一派发循环。
 *
 * P2′ 追加季合同口：seasonPreview（拆集预览）、renderSeason（逐集落库），
 * 入队复用现成 `seriesGeneration.batchGenerateSeason`，不在此重建批量栈。
 * P3-B 追加 renderVideo：合同 → RenderPlan → ffmpeg mp4（不执行用户代码）。
 * P4-B 追加持久化与渲染历史：saveFilm / listFilms / getFilm / renders /
 * renderShot / cancelRender / adoptRender / compose（两表 + 进程内串行运行器）。
 *
 * 错误出口按规范 10.9：tRPC 一律 TRPCError 带正确 code，客户端拿得到分支。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { codeFilmContractSchema, type CodeFilmContract } from "~/lib/codefilm/contract-schema";
import { VRM_MODEL_IDS } from "~/lib/codefilm/builtin-characters";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { contractToShots } from "~/lib/codefilm/contract-to-shots";
import { contractToRuns } from "~/lib/codefilm/contract-to-runs";
import { taskRepository } from "~/lib/core/repository-task";
import { compileContract } from "~/lib/codefilm/contract-compiler.server";
import { runCodeFilm } from "~/server/codefilm/orchestrator";
import {
  previewSeasonContract,
  seasonContractSchema,
  type SeasonContract,
} from "~/lib/codefilm/season-contract";
import { renderSeason } from "~/server/codefilm/season-orchestrator";
import {
  compileRenderPlan,
  type RenderPlan,
  type RenderVrmCharacter,
} from "~/lib/codefilm/render-plan";
import { renderVideo } from "~/server/codefilm/render-video";
import { renderThree } from "~/server/codefilm/render-three";
import { resolveBlenderEngineDir } from "~/server/codefilm/render-blender-core";
import { errorText } from "~/lib/error-message";
import { codeFilmRenderRepository, codeFilmRepository } from "~/lib/core/repository-codefilm";
import { isActiveRenderStatus } from "~/lib/codefilm/render-status";
import { startShotRender, cancelShotRender } from "~/server/codefilm/render-runner";
import { composeCodeFilm } from "~/server/codefilm/compose-codefilm";
import {
  cancelCodeFilmMachine,
  getCodeFilmMachineResult,
  getCodeFilmStatus,
  startCodeFilmRender,
} from "~/server/codefilm/machine-surface";

/** 入参就是合同 JSON；用 z.unknown 接住后由 contract-schema 做唯一校验，
 *  这样 ZodError 的字段路径就是合同字段路径，不套一层 input 外壳。 */
const contractInput = z.unknown();

/** unknown → 合同：非法入参抛 BAD_REQUEST，并把 Zod 的字段路径带给调用方。 */
/** unknown → 季合同：非法入参抛 BAD_REQUEST，并带字段路径。 */
function parseSeason(raw: unknown): SeasonContract {
  const parsed = seasonContractSchema.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new TRPCError({ code: "BAD_REQUEST", message: `季合同不合法：${paths}` });
  }
  return parsed.data;
}

function parseContract(raw: unknown): CodeFilmContract {
  const parsed = codeFilmContractSchema.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `制片合同不合法：${paths}`,
    });
  }
  return parsed.data;
}

/** 读一个内置 VRM 资产为 data URL（modelRef → <engineDir>/assets/vrm/<id>.vrm）。 */
async function readVrmCharacter(modelRef: string, actorId: string): Promise<RenderVrmCharacter> {
  if (!(VRM_MODEL_IDS as ReadonlyArray<string>).includes(modelRef)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `未登记的内置 VRM 资产：${modelRef}` });
  }
  const file = path.join(resolveBlenderEngineDir(), "assets", "vrm", `${modelRef}.vrm`);
  let buf: Buffer;
  try {
    buf = await readFile(file);
  } catch (error) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `${errorText(error, "读取内置 VRM 资产失败")}（modelRef=${modelRef}，期望 ${file}）`,
    });
  }
  return {
    actorId,
    modelRef,
    dataUrl: `data:model/gltf-binary;base64,${buf.toString("base64")}`,
  };
}

async function enrichPlanWithVrms(plan: RenderPlan, contract: CodeFilmContract): Promise<void> {
  const pending: Array<Promise<RenderVrmCharacter>> = [];
  for (const ch of contract.characters) {
    if (ch.modelRef === undefined) {
      continue;
    }
    pending.push(readVrmCharacter(ch.modelRef, ch.id));
  }
  const vrms = await Promise.all(pending);
  if (vrms.length > 0) {
    plan.vrmCharacters = vrms;
  }
}

export const codeFilmRouter = createTRPCRouter({
  /** 编译预览：校验合同并回吐规范化后的合同（字段默认值已补齐）。
   *  P0 的「编译」= 校验 + 规范化；LLM 生成在 P1 接。 */
  compile: authedProcedure.input(contractInput).mutation(({ input }) => {
    return { contract: parseContract(input) };
  }),

  /** 静态 QA：返回逐条字段路径与原因；不通过不抛错，交由调用方决定重试。 */
  validate: authedProcedure.input(contractInput).query(({ input }) => {
    return checkContract(parseContract(input));
  }),

  /** 合同 → 工坊镜头预览（不写 production）。供 UI 在入队前核对镜头表。 */
  toShots: authedProcedure
    .input(
      z.object({
        contract: contractInput,
        fps: z.number().int().positive().optional(),
      }),
    )
    .query(({ input }) => {
      const contract = parseContract(input.contract);
      const report = checkContract(contract);
      if (!report.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `合同未通过静态 QA：${report.issues
            .map((issue) => `${issue.path}: ${issue.message}`)
            .join("; ")}`,
        });
      }
      return {
        shots: contractToShots(contract),
        runs: contractToRuns(contract, { fps: input.fps }),
      };
    }),

  /** P1：从剧本文本让 LLM 编译出合同（有界 QA 修复重试）。不落库。 */
  generate: authedProcedure
    .input(
      z.object({
        scriptMarkdown: z.string().min(1),
        meta: z.object({ title: z.string().optional(), tone: z.string().optional() }).optional(),
        targetShots: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        return await compileContract({
          scriptMarkdown: input.scriptMarkdown,
          ...(input.meta === undefined
            ? {}
            : {
                meta: {
                  ...(input.meta.title === undefined ? {} : { title: input.meta.title }),
                  ...(input.meta.tone === undefined ? {} : { tone: input.meta.tone }),
                },
              }),
          ...(input.targetShots === undefined ? {} : { targetShots: input.targetShots }),
        });
      } catch (error) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: error instanceof Error ? error.message : "合同编译失败",
        });
      }
    }),

  /** P1：合同落 production.shots + 逐镜入队。失败时已建任务逐个补偿取消。 */
  render: authedProcedure
    .input(
      z.object({
        contract: contractInput,
        projectId: z.string().optional(),
        videoWorkflowId: z.string().min(1),
        fps: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return runCodeFilm({
        contract: parseContract(input.contract),
        fps: input.fps,
        projectId: input.projectId ?? null,
        userId: ctx.user.id,
        videoWorkflowId: input.videoWorkflowId,
      });
    }),

  /** P1：按任务 id 批量取逐镜状态（复用 task 仓储，不新增状态体系）。 */
  status: authedProcedure
    .input(z.object({ taskIds: z.array(z.string()).max(256) }))
    .query(async ({ ctx, input }) => {
      const rows = await taskRepository.findByIdsWithImages(input.taskIds);
      return input.taskIds.map((id) => {
        const row = rows.find((item) => item.id === id);
        if (row === undefined || row.userId !== ctx.user.id) {
          return { id, status: "NOT_FOUND" };
        }
        return { id, status: row.status };
      });
    }),

  /** P2′：季合同拆集预览（跨集帧时钟 / 引用校验），不落库。
   *  预览把每集的问题回给界面（不直接抛错）：拆集表要展示逐集校验结果，
   *  真正拒绝入队发生在 renderSeason。 */
  seasonPreview: authedProcedure.input(z.unknown()).query(({ input }) => {
    return previewSeasonContract(parseSeason(input));
  }),

  /** P2′：季合同逐集落 production.shots；入队复用现成 seriesGeneration.batchGenerateSeason。 */
  renderSeason: authedProcedure
    .input(z.object({ season: z.unknown(), seasonId: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      renderSeason({ ctx, season: parseSeason(input.season), seasonId: input.seasonId }),
    ),

  /** P3-B：代码渲染路径。合同过 QA → 编译 RenderPlan → ffmpeg 出 mp4。
   *  只接受合同（不接受任意 RenderPlan），避免外部构造任意滤镜参数。 */
  renderVideo: authedProcedure
    .input(
      z.object({
        backend: z.enum(["ffmpeg", "three"]).default("ffmpeg"),
        contract: z.unknown(),
        frameStep: z.number().int().positive().optional(),
        renderId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      const contract = parseContract(input.contract);
      const report = checkContract(contract);
      if (!report.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `合同未通过静态 QA：${report.issues
            .map((issue) => `${issue.path}: ${issue.message}`)
            .join("; ")}`,
        });
      }
      const plan = compileRenderPlan(contract);
      if (input.backend === "three") {
        await enrichPlanWithVrms(plan, contract);
      }
      return input.backend === "three"
        ? renderThree({ frameStep: input.frameStep, plan, renderId: input.renderId })
        : renderVideo(plan, input.renderId);
    }),

  /* ── P4-B：合同持久化 / 渲染历史 / 逐镜重渲 / 成片 ─────────────────────
   * 显式触发、不建第二套队列：renderShot 建一行历史后交给进程内串行运行器；
   * compose 只拼接「已采用（或最近成功）」的片段。 */

  /** 保存合同：无 id 新建（version=1），有 id 覆盖并把 version +1。 */
  saveFilm: authedProcedure
    .input(
      z.object({
        contract: contractInput,
        id: z.string().min(1).optional(),
        projectId: z.string().optional(),
        title: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const contract = parseContract(input.contract);
      const report = checkContract(contract);
      if (!report.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `合同未通过静态 QA：${report.issues
            .map((issue) => `${issue.path}: ${issue.message}`)
            .join("; ")}`,
        });
      }
      if (input.id === undefined) {
        return codeFilmRepository.createForUser(ctx.user.id, {
          contract,
          projectId: input.projectId ?? null,
          title: input.title,
        });
      }
      return codeFilmRepository.saveForUser(ctx.user.id, input.id, {
        contract,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        title: input.title,
      });
    }),

  /** 当前用户的成片列表（最近更新在前）。 */
  listFilms: authedProcedure.query(({ ctx }) => codeFilmRepository.listByUser(ctx.user.id)),

  /** 单部成片 + 全部渲染历史。 */
  getFilm: authedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const film = await codeFilmRepository.findByIdForUser(ctx.user.id, input.id);
      if (film === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
      }
      return { film, renders: await codeFilmRenderRepository.listByFilm(film.id) };
    }),

  /** 一部成片的渲染历史（最近创建在前）。 */
  renders: authedProcedure
    .input(z.object({ filmId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const film = await codeFilmRepository.findByIdForUser(ctx.user.id, input.filmId);
      if (film === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
      }
      return codeFilmRenderRepository.listByFilm(film.id);
    }),

  /** 逐镜渲染（显式触发）：建历史行后交给进程内串行运行器，立刻返回 PENDING 行。 */
  renderShot: authedProcedure
    .input(z.object({ filmId: z.string().min(1), shotId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const film = await codeFilmRepository.findByIdForUser(ctx.user.id, input.filmId);
      if (film === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
      }
      return startShotRender(film, input.shotId);
    }),

  /** 取消一次渲染（排队中或进行中）：进行中的整树回收。 */
  cancelRender: authedProcedure
    .input(z.object({ renderId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => ({
      cancelled: await cancelShotRender(ctx.user.id, input.renderId),
    })),

  /** 采用某一版：只挪 adoptedAt 指针，不删历史。 */
  adoptRender: authedProcedure
    .input(z.object({ renderId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const row = await codeFilmRenderRepository.findByIdForUser(ctx.user.id, input.renderId);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "渲染记录不存在" });
      }
      const adopted = await codeFilmRenderRepository.adopt(row.filmId, row.shotId, row.id);
      if (!adopted) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "只有已完成的渲染可以设为采用",
        });
      }
      return { adopted, renderId: row.id };
    }),

  /** 合成成片：拼接每镜采用（或最近成功）的片段，ffprobe 自检时长。 */
  compose: authedProcedure
    .input(z.object({ filmId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const film = await codeFilmRepository.findByIdForUser(ctx.user.id, input.filmId);
      if (film === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
      }
      const rows = await codeFilmRenderRepository.listByFilm(film.id);
      const active = rows.find((row) => isActiveRenderStatus(row.status));
      if (active !== undefined) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `还有渲染在进行（${active.id} · 镜头 ${active.shotId}），等它结束或先取消再合成`,
        });
      }
      return composeCodeFilm(film);
    }),

  /* ── 机器面：MCP / CLI 共用的启动 / 状态 / 取消 / 结果四口 ─────────────
   * 全部转调 machine-surface 的服务函数，不另写执行栈；HTTP MCP 执行器与
   * CLI 直接走这四个 procedure。 */

  startRender: authedProcedure
    .input(
      z.object({
        contract: contractInput.optional(),
        filmId: z.string().min(1).optional(),
        title: z.string().min(1).optional(),
        projectId: z.string().optional(),
      }),
    )
    .mutation(({ ctx, input }) => startCodeFilmRender({ ...input, userId: ctx.user.id })),

  renderStatus: authedProcedure
    .input(
      z.object({
        filmId: z.string().min(1),
        wait: z.boolean().optional(),
        waitSeconds: z.number().int().min(1).max(60).optional(),
      }),
    )
    .query(({ ctx, input }) => getCodeFilmStatus({ ...input, userId: ctx.user.id })),

  cancelFilmRender: authedProcedure
    .input(
      z.object({
        filmId: z.string().min(1).optional(),
        renderId: z.string().min(1).optional(),
      }),
    )
    .mutation(({ ctx, input }) => cancelCodeFilmMachine({ ...input, userId: ctx.user.id })),

  filmResult: authedProcedure
    .input(z.object({ filmId: z.string().min(1) }))
    .query(({ ctx, input }) => getCodeFilmMachineResult({ ...input, userId: ctx.user.id })),
});
