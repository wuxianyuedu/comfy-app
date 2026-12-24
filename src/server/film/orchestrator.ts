/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── 影片工坊编排器 ─────────────────────────────────
// 一键完整影片管线：剧本 → 自动分镜（镜头）→ 逐镜视频生成（复用 ComfyUI 视频工作流）
//  → ffmpeg 拼接（+ 字幕 / BGM）→ 一部成片。
// 每个镜头走与手动「视频」页签同一条库工作流链（工作流库 id + 封装），所以不需要任何内置模板。
//
// 本文件是**入口**：只管起跑（`startFilm`）与取消（`cancelFilm`）这两条生命周期，
// 建片在 `film-create.ts`、剧本分镜规划在 `film-script-storyboard.ts`、单镜生成在 `film-shot.ts`、
// 逐镜提交在 `shot-launch.ts`、监看在 `film-watch.ts`。下面原样转出公开面 —— 调用方的导入路径一字不变。

import { TRPCError } from "@trpc/server";
import { db } from "~/lib/db";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { errorText } from "~/lib/error-message";
import { lipSyncWorkflowTemplate } from "~/server/workshop/comfyui";

import { appendFilmLog } from "./film-log";
import { watchFilm } from "./film-watch";
import { isRelayReadyIdle } from "./film-relay-schedule";
import { launchFilmShot, loadFilmProduction } from "./shot-launch";
import { relaySourceIdOfParams } from "./tail-frame";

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

async function launchableShotsFor(id: string, idleShots: Array<StartFilmShot>) {
  const needsRelay = idleShots.some((shot) => relaySourceIdOfParams(shot.params) !== "");
  if (!needsRelay) {
    return idleShots;
  }
  const allShots = await filmShotRepository.listByFilm(id);
  return idleShots.filter((shot) => isRelayReadyIdle(allShots, shot));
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
  const idleShots = await filmShotRepository.listByFilm(id, { status: "IDLE" });
  if (!idleShots.length) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "没有可生成的镜头，请重新创建",
    });
  }
  const shots = await launchableShotsFor(id, idleShots);

  /* 条件抢占（ISSUE #3836）：原先「读 status → 判断 → 无条件 markGenerating」
   * 在双击 / 并发下会双双通过，给每个镜头排两批视频任务（重复算力）。改成
   * 单语句条件写：抢不到（已在 GENERATING/COMPOSING）就直接让位。 */
  const claimed = await filmRepository.claimGenerating(id);
  if (!claimed) {
    return;
  }

  await appendFilmLog(id, "info", `开始逐镜生成（共 ${idleShots.length} 镜）`);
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
    const result = await launchFilmShot({
      filmId: id,
      production,
      projectId: film.projectId,
      shot,
      userId: film.userId,
      wantLipSync,
    });
    for (const warning of result.warnings ?? []) {
      warnings.add(warning);
    }
  }

  // 后台监看 → 合成（循环 rejection 的就地收口在 watchFilm 里那道 .catch，交接重读守卫见 watchFilm 开头）。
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
