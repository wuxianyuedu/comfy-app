/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── 影片工坊编排器 ─────────────────────────────────
// 一键完整影片管线：剧本 → 自动分镜（镜头）→ 逐镜视频生成（复用 ComfyUI 视频工作流）
//  → ffmpeg 拼接（+ 字幕 / BGM）→ 一部成片。
// 每个镜头走与手动「视频」页签同一条库工作流链（工作流库 id + 封装），所以不需要任何内置模板。
//
// 本文件是**入口**：只管起跑（`startFilm`）与取消（`cancelFilm`）这两条生命周期，
// 建片在 `film-create.ts`、剧本分镜规划在 `film-script-storyboard.ts`、单镜生成在 `film-shot.ts`、
// 监看在 `film-watch.ts`。下面原样转出公开面 —— 调用方的导入路径一字不变。

import { TRPCError } from "@trpc/server";
import { db } from "~/lib/db";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { logger } from "~/lib/core/logger";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { asRecord, isRecord } from "~/lib/is-record";
import { collectCharacterLoras } from "~/lib/workshop/character-loras";
import { performanceRefsOf } from "~/lib/workshop/acting-reference";
import { errorText } from "~/lib/error-message";
import {
  classifyShotVideoFailure,
  SHOT_VIDEO_FAILURE_CLEAR_PATCH,
  shotVideoFailurePatch,
} from "~/lib/film/video-retry";

import { appendFilmLog } from "./film-log";
import { generateVideoShot } from "./film-shot";
import { ensureShotAudio, prepareShotAudio } from "./audio-task";
import { lipSyncWorkflowTemplate } from "~/server/workshop/comfyui";
import { watchFilm } from "./film-watch";

export type { CreateFilmInput, FilmShotInput } from "./film-types";
export type { CreateFilmFromProjectInput } from "./film-create";
export { createFilm, createFilmFromProject } from "./film-create";

// ── start (autopilot) ───────────────────────────────────────
function warningsResult(warnings: ReadonlySet<string>): { warnings?: Array<string> } | undefined {
  if (warnings.size === 0) {
    return undefined;
  }
  return { warnings: [...warnings] };
}

type StartFilmShot = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];

async function markShotFailedWithReason(shotId: string, error: unknown): Promise<void> {
  await filmShotRepository.markFailed(shotId);
  await filmShotRepository.patchParams(
    shotId,
    shotVideoFailurePatch(classifyShotVideoFailure(error)),
  );
}
type ProductionRow = NonNullable<Awaited<ReturnType<typeof productionRepository.getForUser>>>;

function productionCharactersOf(row: ProductionRow | null): Array<unknown> {
  return row !== null && Array.isArray(row.characters) ? row.characters : [];
}

function characterIdsForProductionShot(
  row: ProductionRow | null,
  shotId: StartFilmShot["shotId"],
): Array<string> {
  if (row === null || typeof shotId !== "string" || shotId === "" || !Array.isArray(row.shots)) {
    return [];
  }
  for (const raw of row.shots) {
    if (!isRecord(raw) || raw.id !== shotId) {
      continue;
    }
    const ids = raw.characterIds;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  }
  return [];
}

type ShotCharacterFields = {
  loras?: Array<{ name: string; strength: number }>;
  performanceVideos?: Array<string>;
};

/** 按镜头出场角色汇总 LoRA 与表演参考视频，供 generateVideoShot 的统一下发字段。 */
function shotCharacterFields(
  production: ProductionRow | null,
  shotId: StartFilmShot["shotId"],
): ShotCharacterFields {
  const characters = productionCharactersOf(production);
  const ids = characterIdsForProductionShot(production, shotId);
  const loras = collectCharacterLoras(characters, ids);
  const performanceVideos = performanceRefsOf(characters, ids);
  return {
    ...(loras.length === 0 ? {} : { loras }),
    ...(performanceVideos.length === 0 ? {} : { performanceVideos }),
  };
}

async function loadFilmProduction(
  userId: string,
  projectId: string | null,
): Promise<ProductionRow | null> {
  if (!projectId) {
    return null;
  }
  try {
    return (await productionRepository.getForUser(userId, projectId)) ?? null;
  } catch (error: unknown) {
    logger.warn(
      `[film] 读取项目角色 LoRA 失败（project=${projectId}）：${errorText(error, "读取失败")}`,
    );
    return null;
  }
}

async function prepareStartFilmShot(input: {
  filmId: string;
  shot: StartFilmShot;
  userId: string;
  wantLipSync: boolean;
}): Promise<{ audioPrepError: string; params: StartFilmShot["params"] }> {
  if (input.wantLipSync) {
    const prepared = await prepareShotAudio({
      filmId: input.filmId,
      params: input.shot.params,
      shotId: input.shot.id,
      userId: input.userId,
    });
    if (prepared.audioPath !== "") {
      return {
        audioPrepError: "",
        params: { ...asRecord(input.shot.params), audioPath: prepared.audioPath },
      };
    }
    if (prepared.error !== "") {
      return { audioPrepError: prepared.error, params: input.shot.params };
    }
  }
  return { audioPrepError: "", params: input.shot.params };
}

async function recordShotWarnings(
  id: string,
  shotOrder: number,
  shotWarnings: ReadonlyArray<string> | undefined,
  collected: Set<string>,
): Promise<void> {
  if (shotWarnings === undefined) {
    return;
  }
  for (const warning of shotWarnings) {
    collected.add(warning);
    await appendFilmLog(id, "warn", `镜头 ${shotOrder + 1} 参数未生效：${warning}`);
  }
}

export async function startFilm(
  id: string,
  opts: { skipCompose?: boolean } = {},
): Promise<{ warnings?: Array<string> } | undefined> {
  const film = await filmRepository.findById(id);
  if (!film) {
    throw new TRPCError({ code: "NOT_FOUND", message: "影片不存在" });
  }

  /* 重跑恢复口（#4595）：影片被判 FAILED（含监看超时）后，把失败镜头重置回
   * IDLE 再领——已 SUCCEEDED 的镜头保留视频不重跑，只补没完成的那些。 */
  if (film.status === "FAILED") {
    await filmShotRepository.markFailedShotsIdle(id);
  }
  const shots = await filmShotRepository.listByFilm(id, { status: "IDLE" });
  if (!shots.length) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "没有可生成的镜头，请重新创建",
    });
  }

  /* 条件抢占（ISSUE #3836）：原先「读 status → 判断 → 无条件 markGenerating」
   * 在双击 / 并发下会双双通过，给每个镜头排两批视频任务（重复算力）。改成
   * 单语句条件写：抢不到（已在 GENERATING/COMPOSING）就直接让位。 */
  const claimed = await filmRepository.claimGenerating(id);
  if (!claimed) {
    return;
  }

  await appendFilmLog(id, "info", `开始逐镜生成（共 ${shots.length} 镜）`);
  /* 配了口型工作流的影片才走「先等对白音轨」的前置（ISSUE #6262）：没配的影片
   * 保持既有顺序（视频先起、TTS 后起），不为自己不消费的音频多等一轮。 */
  const wantLipSync = lipSyncWorkflowTemplate() !== null;
  const warnings = new Set<string>();
  const production = await loadFilmProduction(film.userId, film.projectId);

  for (const shot of shots) {
    /* 每轮先重读影片状态（ISSUE #3867）：用户在逐镜提交中途取消（或影片已因
     * 异常离场）时，剩余镜头不再向 ComfyUI 提交——原先不看状态一路提交完，
     * 取消后这些任务照常执行、白烧算力且无人取消。 */
    const current = await filmRepository.findById(id);
    if (current?.status !== "GENERATING") {
      await appendFilmLog(id, "warn", "影片已不在生成中，停止提交剩余镜头");
      return warningsResult(warnings);
    }
    try {
      /* 口型前置（ISSUE #6262）：配了口型工作流时，先让本镜对白音轨落盘，
       * 再提交视频；TTS 失败 / 超时只记回落提示，视频照走 i2v。 */
      const { audioPrepError, params: shotParams } = await prepareStartFilmShot({
        filmId: id,
        shot,
        userId: film.userId,
        wantLipSync,
      });
      const characterFields = shotCharacterFields(production, shot.shotId);
      const generated = await generateVideoShot(
        film.userId,
        {
          prompt: shot.prompt,
          negative: shot.negative,
          params: shotParams,
          ...characterFields,
        },
        { projectId: film.projectId, shotId: shot.shotId },
      );
      if (audioPrepError !== "" && generated.via === "i2v") {
        generated.lipSyncFallback = `对白音轨未就绪（${audioPrepError}）⇒ 本镜回落图生视频，口型未同步`;
      }
      const taskId = generated.taskId;
      try {
        await filmShotRepository.markQueued(shot.id, taskId);
        /* 片段生成通道留痕（ISSUE #6262）：lipSync = 真喂了音频，i2v = 回落；
         * 有对白没配口型工作流时同一条里带可见回落提示。 */
        await filmShotRepository.patchParams(shot.id, {
          ...SHOT_VIDEO_FAILURE_CLEAR_PATCH,
          lipSyncNotice: generated.lipSyncFallback ?? "",
          videoVia: generated.via,
        });
        if (generated.lipSyncFallback !== undefined) {
          await appendFilmLog(
            id,
            "warn",
            `镜头 ${shot.order + 1} 口型回落：${generated.lipSyncFallback}`,
          );
        }
        await recordShotWarnings(id, shot.order, generated.warnings, warnings);
        /* 逐镜对白（ISSUE #5244）：有 ttsParams 才起任务，失败只记日志、不改视频镜头态。
         * 口型影片已在视频前等过音轨（上面的 prepareShotAudio），这里不再重复起任务。 */
        if (!wantLipSync) {
          await ensureShotAudio(film.userId, id, shot.id, shot.params);
        }
      } catch (error) {
        /* 记账失败的补偿（ISSUE #3867）：任务行已真实建立、会被执行器领取——
         * 只把镜头标 FAILED 会留下一个照跑的孤儿任务。先取消它再记账。 */
        await markShotFailedWithReason(shot.id, error);
        await cancelTask(taskId).catch((cancelError: unknown) => {
          /* 补偿取消失败要看得见（ISSUE #4254）：任务行还是 QUEUED、会被
           * 派发照常执行——「已补偿取消任务」的日志不能掩盖这次失败。 */
          const detail = errorText(cancelError, "补偿取消失败");
          logger.warn(`[film] 补偿取消任务失败（task=${taskId}）：${detail}`);
          void appendFilmLog(
            id,
            "error",
            `${errorText(error, `镜头 ${shot.order + 1} 记账失败`)}；补偿取消任务 ${taskId} 也失败（${detail}）——任务可能仍会被执行，请到 ComfyUI 侧手动中断。`,
          ).catch(() => undefined);
        });
        await appendFilmLog(
          id,
          "error",
          `${errorText(error, `镜头 ${shot.order + 1} 记账失败`)}（已补偿取消任务 ${taskId}）`,
        );
      }
    } catch (error) {
      logger.warn(
        `[film] 镜头提交失败（film=${id} shot=${shot.id}）：${errorText(error, "提交失败")}`,
      );
      await markShotFailedWithReason(shot.id, error);
      await appendFilmLog(id, "error", errorText(error, `镜头 ${shot.order + 1} 提交失败`));
    }
  }

  // 后台监看 → 合成（循环 rejection 的就地收口在 watchFilm 里那道 .catch，#4216；
  // 交接重读段的守卫见 watchFilm 开头，#4220 —— 两段合起来 watchFilm 不 reject）。
  void watchFilm(id, { skipCompose: opts.skipCompose === true });
  return warningsResult(warnings);
}

// ── watch + update：拆到 film-watch.ts（文件行数硬闸，#4595）─────────
export { resumeStalledFilms } from "./film-watch";

// ── cancel ──────────────────────────────────────────────────
export async function cancelFilm(id: string) {
  const film = await filmRepository.findById(id);
  if (!film) {
    return;
  }
  const shots = await filmShotRepository.listActiveWithTask(id);
  for (const s of shots) {
    if (s.taskId !== null && s.taskId !== "") {
      await cancelTask(s.taskId).catch((cancelError: unknown) => {
        /* 补偿取消失败要看得见（ISSUE #4269，范式同 #4254）：取消影片时子任务
         * 撤单失败，任务仍会在 ComfyUI 侧继续执行烧 GPU——不能静默。 */
        logger.warn(
          `[film] cancelFilm 补偿取消任务失败（task=${s.taskId}）：${errorText(cancelError, "补偿取消失败")}`,
        );
      });
    }
  }
  /* 两步收进同一事务（ISSUE #3867）：「镜头染 FAILED」与「影片置 CANCELLED」
   * 分两次提交时，中途失败会留下「镜头已失败、影片还 GENERATING」的半态，
   * 只能靠监看超时兜底。 */
  await db.transaction(
    async (tx) => {
      await filmShotRepository.markAllActiveFailed(id, tx);
      await filmRepository.markCancelled(id, tx);
    },
    { behavior: "immediate" },
  );
  await appendFilmLog(id, "warn", "影片已取消");
}
