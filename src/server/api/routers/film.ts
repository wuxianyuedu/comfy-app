import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { CLIP_DECISIONS, readClipDecision, type ClipDecisionState } from "~/lib/film/clip-approval";
import { filmLipSyncProcedures } from "./film-lip-sync";
import { FILM_COMPOSE_SIZE } from "~/lib/film/film-size";
import { isSafeBgmName } from "~/lib/film/bgm-name";
import {
  DEFAULT_SUBTITLE_STYLE_ID,
  buildFilmSubtitleCues,
  normalizeSubtitleItems,
  normalizeSubtitleTrack,
  subtitleStylePreset,
} from "~/lib/film/subtitles";
import { effectiveShotDuration } from "~/lib/film/shot-timing";
import { dialogueOfParams, wordTimingsOfParams } from "~/server/film/compose-params";
import { promises as fs } from "node:fs";
import path from "node:path";
import { filmsRoot } from "~/lib/media/output-paths";

/** 尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数）。老口径的 "1280x720"
 *  字符串仍收 —— 由 `toSizeSpec` 归一，落库一律是尺寸表达。 */
const sizeSpecSchema = z.object({
  ratio: z.string(),
  clarity: z.string(),
  multiple: z.number().int(),
});

/** bgmName 的输入边界（ISSUE #4738）：只收单段安全文件名（判据与 composeFilm
 *  的根内包含校验共用 `isSafeBgmName`）—— 此前 `z.string()` 裸收，tRPC 直调传
 *  `../../x.mp3` 能让 ffmpeg 读 films/bgm 之外的任意本机文件。 */
const bgmNameSchema = z
  .string()
  .max(255)
  .refine(isSafeBgmName, "BGM 文件名不合法（须是上传口生成的单段文件名）");

export const filmRouter = createTRPCRouter({
  /* GET /api/film —— 读 */
  list: authedProcedure.query(async ({ ctx }) => {
    const films = await filmRepository.listByUser(ctx.user.id);
    const { isFFmpegAvailable } = await import("~/server/film/compose-film");
    return { films, ffmpegAvailable: await isFFmpegAvailable() };
  }),

  /* 成片字幕导出：与烧录同源的整片 SRT（ISSUE #5210）。
   *  id 只收单段标识（防路径穿越），且必须属于当前用户；文件不存在返回空串而不是报错。 */
  subtitleSrt: authedProcedure
    .input(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }))
    .query(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      const srt = await fs
        .readFile(path.join(filmsRoot(), `${input.id}.srt`), "utf8")
        .catch(() => "");
      return { srt };
    }),

  /* 字幕校对页：读取独立字幕轨（已保存优先；regenerate=true 时按台词与配音重算）。 */
  subtitles: authedProcedure
    .input(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]+$/),
        regenerate: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      const saved = normalizeSubtitleTrack(film.subtitleTrack);
      if (saved !== null && input.regenerate !== true) {
        return {
          items: saved.items,
          styleId: saved.styleId,
          saved: true,
          burnError: film.subtitleBurnError ?? null,
        };
      }
      const shots = await filmShotRepository.listByFilm(input.id);
      const sourceShots = shots.map((shot) => {
        const params = shot.params;
        const duration = effectiveShotDuration(
          { duration: shot.duration, params },
          { fps: film.fps, framesPerShot: film.framesPerShot },
        );
        const words =
          film.wordSubtitleOn === false ? undefined : (wordTimingsOfParams(params) ?? undefined);
        return {
          dialogue: dialogueOfParams(params),
          duration,
          ...(words === undefined ? {} : { words }),
        };
      });
      return {
        items: buildFilmSubtitleCues(sourceShots, {
          wordAligned: film.wordSubtitleOn !== false,
        }),
        styleId: saved?.styleId ?? DEFAULT_SUBTITLE_STYLE_ID,
        saved: false,
        burnError: film.subtitleBurnError ?? null,
      };
    }),

  /* 保存校对后的字幕轨（条目文本 / 起止时间与样式预设）。 */
  saveSubtitles: authedProcedure
    .input(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]+$/),
        items: z
          .array(
            z.object({
              end: z.number(),
              start: z.number(),
              text: z.string().max(500),
            }),
          )
          .max(1000),
        styleId: z.string().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      const normalized = normalizeSubtitleItems(input.items);
      if (normalized.error !== null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: normalized.error });
      }
      const styleId = subtitleStylePreset(input.styleId).id;
      await filmRepository.updateSubtitleTrack(input.id, {
        items: normalized.items,
        styleId,
      });
      return { ok: true, items: normalized.items, styleId };
    }),

  /* 字幕校对后只重跑字幕烧录段（读无字幕底片，不重新编码镜头）。 */
  composeSubtitles: authedProcedure
    .input(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }))
    .mutation(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      if (film.status !== "DONE" && film.status !== "FAILED") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "影片还在生成中，等成片落盘后再校对字幕",
        });
      }
      const { composeFilmSubtitles } = await import("~/server/film/compose-subtitles-reburn");
      const result = await composeFilmSubtitles(input.id);
      return {
        ok: result.status === "done",
        error: result.error ?? null,
      };
    }),

  /* POST /api/film —— 新建：create */
  create: authedProcedure
    .input(
      z.object({
        title: z.string().min(1).max(200),
        script: z.string().min(1),
        type: z.string().min(1),
        tone: z.string().max(200).optional(),
        styleSlug: z.string().min(1).nullable().optional(),
        /** 系列视觉圣经 / 禁止清单（ISSUE #5283）：随逐镜提示词下发，不落新列。 */
        visualBible: z.string().max(8000).optional(),
        negativeExtra: z.string().max(4000).optional(),
        size: z.union([sizeSpecSchema, z.string()]).optional(),
        fps: z.number().int().positive().optional(),
        framesPerShot: z.number().int().positive().optional(),
        subtitleOn: z.boolean().optional(),
        bgmName: bgmNameSchema.nullable().optional(),
        bgmVolume: z.number().min(0).max(2).optional(),
        bgmFadeIn: z.number().min(0).max(30).optional(),
        bgmFadeOut: z.number().min(0).max(30).optional(),
        bgmLoop: z.boolean().optional(),
        /** 逐镜生成用的工作流库视频工作流 id（本地链路唯一来源）。 */
        videoWorkflowId: z.string().optional(),
        /** 文生视频镜头合成首帧用的图类工作流 id。 */
        imageWorkflowId: z.string().optional(),
        /** 逐镜对白 T2S 工作流 id（ISSUE #5244）；不配则只出字幕不出配音。 */
        ttsWorkflowId: z.string().optional(),
        /** 影片级口型工作流 id（工作流库）；缺省回落全局配置。 */
        lipSyncWorkflowId: z.string().max(100).optional(),
        /** 词级字幕开关（ISSUE #5277）；默认整句口径。 */
        wordSubtitleOn: z.boolean().optional(),
        /** 选型来源（ISSUE #5278）：用户指定 / 推荐包导入。 */
        workflowSource: z.enum(["user", "pack"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      /* 建片（含分镜）收在 orchestrator 里：分镜解析 + 逐镜 params（帧数 / 帧率 /
       * 尺寸表达 / 工作流库 id）与画幅折算只此一处，路由不再各写一份。 */
      const { createFilm } = await import("~/server/film/orchestrator");
      const { id, shots } = await createFilm({
        userId: ctx.user.id,
        title: input.title,
        script: input.script,
        type: input.type,
        tone: input.tone,
        styleSlug: input.styleSlug,
        size: input.size ?? FILM_COMPOSE_SIZE,
        fps: input.fps,
        framesPerShot: input.framesPerShot,
        subtitleOn: input.subtitleOn,
        visualBible: input.visualBible,
        negativeExtra: input.negativeExtra,
        bgmName: input.bgmName,
        bgmVolume: input.bgmVolume,
        bgmFadeIn: input.bgmFadeIn,
        bgmFadeOut: input.bgmFadeOut,
        bgmLoop: input.bgmLoop,
        videoWorkflowId: input.videoWorkflowId,
        imageWorkflowId: input.imageWorkflowId,
        ttsWorkflowId: input.ttsWorkflowId,
        lipSyncWorkflowId: input.lipSyncWorkflowId,
        wordSubtitleOn: input.wordSubtitleOn,
        workflowSource: input.workflowSource,
      });
      return { id, shots };
    }),

  /* POST /api/film/from-project —— 从统一项目建片（Phase 5 接入，设计 §6.3）：
   *  镜头取自该项目的 production.shots（工坊定稿），不再走「自建剧本 → LLM 平行分镜」。 */
  createFromProject: authedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        visualBible: z.string().max(8000).optional(),
        negativeExtra: z.string().max(4000).optional(),
        styleSlug: z.string().min(1).nullable().optional(),
        videoWorkflowId: z.string().optional(),
        imageWorkflowId: z.string().optional(),
        /** 逐镜对白 T2S 工作流 id（ISSUE #5244）。 */
        ttsWorkflowId: z.string().optional(),
        /** 影片级口型工作流 id（工作流库）；缺省回落项目默认 / 全局配置。 */
        lipSyncWorkflowId: z.string().max(100).optional(),
        /** 词级字幕开关（ISSUE #5277）。 */
        wordSubtitleOn: z.boolean().optional(),
        /** 选型来源（ISSUE #5278）。 */
        workflowSource: z.enum(["user", "pack"]).optional(),
        title: z.string().min(1).max(200).optional(),
        type: z.string().min(1).optional(),
        size: z.union([sizeSpecSchema, z.string()]).optional(),
        fps: z.number().int().positive().optional(),
        framesPerShot: z.number().int().positive().optional(),
        subtitleOn: z.boolean().optional(),
        bgmName: bgmNameSchema.nullable().optional(),
        bgmVolume: z.number().min(0).max(2).optional(),
        bgmFadeIn: z.number().min(0).max(30).optional(),
        bgmFadeOut: z.number().min(0).max(30).optional(),
        bgmLoop: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { createFilmFromProject } = await import("~/server/film/orchestrator");
      const { id, shots } = await createFilmFromProject({
        userId: ctx.user.id,
        ...input,
      });
      return { id, shots };
    }),

  /* GET /api/film/[id] —— 读 */
  detail: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const film = await filmRepository.findByIdForUser(ctx.user.id, input.id, {
      includeShots: true,
    });
    /* 按 `findByIdForUser` 取片 = 越权与不存在天然同形；但错误必须是 **NOT_FOUND**
     * 而不是裸 Error —— 后者会被 tRPC 归成 INTERNAL_SERVER_ERROR，客户端拿不到能
     * 分支的码、服务端还把一次正常点击报成故障（口径同 A2 / A3 / A12）。 */
    if (!film) {
      throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
    }
    return { film };
  }),

  /* POST /api/film/[id]/cancel —— 新建 */
  cancel: authedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
    if (!film) {
      throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
    }
    /* 终态幂等（ISSUE #3894）：DONE / FAILED / CANCELLED 已收尾，取消不再改写
     * 终态、按幂等处理（markCancelled 侧同批加了终态守卫，双保险）。 */
    if (film.status === "DONE" || film.status === "FAILED" || film.status === "CANCELLED") {
      return { ok: true };
    }
    await filmRepository.markCancelled(input.id);
    return { ok: true };
  }),

  /* POST /api/film/[id]/start —— 新建 */
  start: authedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
    if (!film) {
      throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
    }
    const { startFilm } = await import("~/server/film/orchestrator");
    await startFilm(input.id);
    return { ok: true };
  }),

  /* POST /api/film/[id]/compose —— 新建 */
  compose: authedProcedure
    .input(
      z.object({
        id: z.string(),
        encodeProfile: z.enum(["master", "review"]).optional(),
        interpolate: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      /* 不可合成的状态在入口就给**可行动**的错误：此前一律 ok:true，
       * 而 composeFilm 里 claimComposing 抢不到就静默让位——GENERATING 期间误触发
       * 会拿「部分成片」过早 markDone 定格成 DONE，此后剩余镜头完成的自动合成被
       * DONE 挡住、再点也悄无声息，影片永久失去重合成出口。
       * 只放行 FAILED（「重新合成」是恢复出口），其余状态
       * 逐个给可行动文案；COMPOSING 的并发第二次由 claimComposing 的原子守卫兜底，
       * 这里也如实告知「正在合成中」而不是冒充成功。监看循环的自动合成直调
       * composeFilm、不经过本路由，不受这道闸影响。 */
      if (film.status !== "FAILED") {
        const blockedMessage =
          {
            PARSING: "影片还在解析剧本，还没有可合成的镜头",
            GENERATING: "镜头还在生成中，等全部完成后再合成（可在成片面板看进度）",
            COMPOSING: "影片正在合成中，请等这一次完成",
            DONE: "影片已完成合成，无需重复合成",
            CANCELLED: "影片已取消，不能合成",
          }[film.status] ?? "当前状态不可合成，请等影片生成完成";
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: blockedMessage });
      }
      const { composeFilm } = await import("~/server/film/compose-film");
      const options =
        input.encodeProfile === undefined && input.interpolate === undefined
          ? undefined
          : {
              ...(input.encodeProfile === undefined ? {} : { encodeProfile: input.encodeProfile }),
              ...(input.interpolate === undefined ? {} : { interpolate: input.interpolate }),
            };
      if (options === undefined) {
        await composeFilm(input.id);
      } else {
        await composeFilm(input.id, options);
      }
      return { ok: true };
    }),

  ...filmLipSyncProcedures,

  /** 片段级审批：批准 / 驳回 / 重置单镜片段决定（params 同源落库）。 */
  setClipDecision: authedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        shotId: z.string().min(1),
        decision: z.enum(CLIP_DECISIONS),
        reason: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      const shots = await filmShotRepository.listByFilm(input.id);
      if (!shots.some((shot) => shot.id === input.shotId)) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片里找不到这一镜片段" });
      }
      await filmShotRepository.setClipDecision(input.shotId, input.decision, input.reason ?? "");
      await syncFilmClipDecisions(ctx.user.id, film.projectId, input.id);
      return { ok: true };
    }),

  /** 只重出被驳回的片段（可指定单镜）：重置被驳回镜头并重新起片，其余镜头保留。 */
  retakeRejected: authedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        shotId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const film = await filmRepository.findByIdForUser(ctx.user.id, input.id);
      if (!film) {
        throw new TRPCError({ code: "NOT_FOUND", message: "成片不存在" });
      }
      const reset = await filmShotRepository.resetRejectedShots(
        input.id,
        input.shotId === undefined ? {} : { shotId: input.shotId },
      );
      if (reset.length === 0) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: input.shotId === undefined ? "没有被驳回的片段" : "这一镜不是被驳回状态",
        });
      }
      if (film.status === "GENERATING" || film.status === "COMPOSING") {
        await filmRepository.markFailed(input.id, "被驳回片段等待重出");
      }
      const { startFilm } = await import("~/server/film/orchestrator");
      await startFilm(input.id);
      await syncFilmClipDecisions(ctx.user.id, film.projectId, input.id);
      return { ok: true, retaken: reset.length };
    }),
});

/** 把成片镜头的片段决定投影回关联项目的 run（key = 统一镜头 id，缺省用成片镜头 id）。 */
async function syncFilmClipDecisions(
  userId: string,
  projectId: string | null,
  filmId: string,
): Promise<void> {
  if (projectId === null || projectId === "") {
    return;
  }
  const shots = await filmShotRepository.listByFilm(filmId);
  const decisions: Record<string, ClipDecisionState> = {};
  for (const shot of shots) {
    decisions[shot.shotId ?? shot.id] = readClipDecision(shot.params);
  }
  await productionRepository.mutateRun(userId, projectId, (current) => ({
    meta: undefined,
    next: {
      ...current,
      clipDecisions: { ...current.clipDecisions, ...decisions },
    },
  }));
}
