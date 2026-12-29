/* sequential-await: 逐镜拼接必须按镜序串行执行，后一镜依赖前一镜的临时产物 */
/**
 * 成片合成准备阶段（拆分）：抢占 / 失败镜日志 / 连续性与锚点检查 /
 * 逐镜归一化 / 拼接。公开面只由 compose-film.ts 组合。
 */
import "server-only";

import { TRPCError } from "@trpc/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { filmRepository, filmShotRepository, taskRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { asRecord } from "~/lib/is-record";
import { sizeSpecDims, toSizeSpec } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import { filmsRoot } from "~/lib/media/output-paths";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import type { FilmEncodeProfileId } from "~/lib/film/film-output";
import { buildNormalizeArgs, buildSegmentVf, clipPathOf } from "./compose-steps";
import { normalizeFilmOutputSpec } from "~/lib/film/film-output";
import { SHOT_PARAM_KEYS, readShotCharacterIds } from "~/lib/film/shot-params";
import { FILM_EDGE_FADE_SEC, planBoundaryTransitions } from "./compose-transitions";
import { assembleFilmClips } from "./compose-assemble";
import { dialogueOfParams } from "./compose-params";
import { appendFilmLog } from "./film-log";
import type { probeFilm } from "./film-quality";
import { checkFilmAudit, runFilmAudit } from "./film-audit";
import type { FilmAudit } from "./film-audit";
import { isFFmpegAvailable, runFFmpeg } from "./compose-ffmpeg";
import { anchorIssues, continuityIssues, normalizeAnchors } from "~/lib/workshop/segments";
import { effectiveShotDuration, selectedShotSegment } from "~/lib/film/shot-timing";
import { lipSyncCoverageOf } from "~/lib/film/lip-sync";

type ComposeFilmRow = NonNullable<Awaited<ReturnType<typeof filmRepository.findById>>>;
type ComposeShotRow = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];
type ComposeSizeDims = ReturnType<typeof sizeSpecDims>;

export type { ComposeFilmRow, ComposeShotRow, ComposeSizeDims };

/** 成片观感自检：把 audit 结论并入硬 / 软问题清单。 */
export async function applyFilmAudit(
  id: string,
  finalPath: string,
  probe: NonNullable<Awaited<ReturnType<typeof probeFilm>>>,
  hardIssues: Array<string>,
  softIssues: Array<string>,
): Promise<FilmAudit | null> {
  const auditResult = await runFilmAudit(finalPath);
  if (auditResult === null) {
    await appendFilmLog(id, "warn", "成片观感自检没跑起来（没量到，不等于通过）");
    return null;
  }
  const verdict = checkFilmAudit(auditResult, probe.duration, { hasAudio: probe.hasAudio });
  hardIssues.push(...verdict.errors);
  softIssues.push(...verdict.warnings);
  return auditResult;
}

async function claimFilmForCompose(id: string): Promise<ComposeFilmRow | null> {
  const film = await filmRepository.findById(id);
  if (!film) {
    return null;
  }
  /* 条件抢占：双击「重新合成」此前会双双通过读态判断，
   * 两个 ffmpeg 同时写同一个临时目录与最终 mp4。改成单语句条件写：
   * 抢不到（已在 COMPOSING/DONE）就让位。 */
  const claimed = await filmRepository.claimComposing(id);
  return claimed ? { ...film, subtitleBurnError: null } : null;
}

/** 知情交付：缺段的片子先把失败镜头的原因写进影片日志。 */
async function logComposeStart(id: string): Promise<void> {
  const failedShots = await filmShotRepository.listByFilm(id, { status: "FAILED" });
  if (failedShots.length === 0) {
    await appendFilmLog(id, "info", "所有镜头完成，开始合成影片…");
    return;
  }
  const taskIds = failedShots
    .map((shot) => shot.taskId)
    .filter((taskId): taskId is string => taskId !== null && taskId !== "");
  const reasonById = new Map(
    (await taskRepository.findExecutionProgressMany(taskIds)).map((row) => [row.id, row.error]),
  );
  const detail = failedShots
    .map((shot) => {
      const reason =
        shot.taskId !== null && shot.taskId !== "" ? reasonById.get(shot.taskId) : undefined;
      return `第 ${shot.order + 1} 镜（${reason ?? "原因未记录"}）`;
    })
    .join("、");
  await appendFilmLog(id, "warn", `部分镜头生成失败：${detail}；将使用其余镜头合成成片`);
  await appendFilmLog(id, "info", "开始合成影片…");
}

/** 逐镜连续性：从项目草稿取有数据的项做只读核对，只给温和提示。 */
async function logContinuityIssues(
  id: string,
  film: ComposeFilmRow,
  shots: ReadonlyArray<ComposeShotRow>,
): Promise<void> {
  if (film.projectId === null) {
    return;
  }
  const production = await productionRepository
    .getForUser(film.userId, film.projectId)
    .catch(() => null);
  if (production === null) {
    return;
  }
  const continuity = continuityIssues({
    characters: production.characters,
    scenes: production.scenes,
    shots: shots.map((shot) => {
      const dialogue = dialogueOfParams(shot.params);
      const duration = shot.duration;
      const sceneId = shot.heading;
      return {
        characterIds: readShotCharacterIds(shot.params),
        ...(dialogue === null ? {} : { dialogue }),
        ...(duration === null ? {} : { duration }),
        ...(sceneId === null ? {} : { sceneId }),
      };
    }),
  });
  await Promise.all(continuity.map((issue) => appendFilmLog(id, "warn", issue)));
}

/** 跨镜五锚：相邻镜同一锚都填却不同 / 只填一镜时给温和提示。 */
async function logAnchorIssues(id: string, shots: ReadonlyArray<ComposeShotRow>): Promise<void> {
  const anchorWarnings = anchorIssues(
    shots.map((shot) => normalizeAnchors(asRecord(shot.params)?.[SHOT_PARAM_KEYS.anchors])),
  );
  await Promise.all(anchorWarnings.map((issue) => appendFilmLog(id, "warn", issue)));
}

export async function prepareComposeContext(id: string): Promise<{
  film: ComposeFilmRow;
  shots: Array<ComposeShotRow>;
  size: ComposeSizeDims;
  tmpDir: string;
  upscaleToTarget: boolean;
} | null> {
  const film = await claimFilmForCompose(id);
  if (film === null) {
    return null;
  }
  await logComposeStart(id);
  const ok = await isFFmpegAvailable();
  if (!ok) {
    await filmRepository.markFailed(
      id,
      "未检测到 ffmpeg，无法合成。请安装 ffmpeg 后点「重新合成」",
    );
    await appendFilmLog(
      id,
      "error",
      "未检测到 ffmpeg。请安装 ffmpeg 并设置环境变量 FFMPEG_BIN（或确保 ffmpeg 在 PATH 中），然后点击「重新合成」。",
    );
    return null;
  }
  const shots = await filmShotRepository.listByFilm(id, {
    status: "SUCCEEDED",
    onlyWithVideo: true,
  });
  if (!shots.length) {
    await filmRepository.markFailed(id, "没有可用的镜头视频");
    return null;
  }
  await logContinuityIssues(id, film, shots);
  await logAnchorIssues(id, shots);
  const lipSyncCoverage = lipSyncCoverageOf(shots);
  if (lipSyncCoverage.missedShots > 0) {
    await appendFilmLog(id, "warn", `${lipSyncCoverage.missedShots} 镜有对白但未走口型通道`);
  } else if (lipSyncCoverage.dialogueShots > 0) {
    await appendFilmLog(
      id,
      "info",
      `口型覆盖：${lipSyncCoverage.coveredShots}/${lipSyncCoverage.dialogueShots} 镜走口型通道`,
    );
  }
  /* 成片画幅：按生效的尺寸表折算像素，不沿用编译期默认快照。 */
  const sizeTable = await loadSizePresetTable();
  const size = sizeSpecDims(toSizeSpec(film.size), "video", sizeTable);
  const projectOutput =
    film.projectId === null
      ? null
      : await productionRepository.getForUser(film.userId, film.projectId).catch(() => null);
  const upscaleToTarget = normalizeFilmOutputSpec(projectOutput?.output).upscaleToTarget === true;
  if (upscaleToTarget) {
    await appendFilmLog(
      id,
      "info",
      `交付前放大已启用：成片按 lanczos 放大到目标分辨率 ${size.width}×${size.height}`,
    );
  }
  const tmpDir = path.join(filmsRoot(), `_tmp_${id}`);
  await fs.mkdir(tmpDir, { recursive: true });
  await fs.mkdir(filmsRoot(), { recursive: true });
  return { film, shots, size, tmpDir, upscaleToTarget };
}

type RenderShotArgs = {
  cwd: string;
  encodeProfile?: FilmEncodeProfileId | undefined;
  film: ComposeFilmRow;
  id: string;
  index: number;
  interpolate?: boolean | undefined;
  shot: ComposeShotRow;
  shotsCount: number;
  size: ComposeSizeDims;
  tmpDir: string;
  upscaleToTarget?: boolean | undefined;
};

/** 单镜归一化：选段裁剪 / 整片首尾淡入淡出（字幕统一在成片级烧录阶段处理），失败时带镜号与原因。 */
async function renderOneShot(args: RenderShotArgs): Promise<number> {
  const { cwd, film, id, index, shot, shotsCount, size, tmpDir } = args;
  const { videoPath } = shot;
  if (videoPath === null || videoPath === "") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `镜头 ${index + 1} 缺少视频文件，无法合成`,
    });
  }
  const clip = clipPathOf(cwd, videoPath);
  if (clip === null) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `镜头 ${index + 1} 的视频地址不在产物目录内：${clampText(videoPath, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
    });
  }
  const segOut = path.join(tmpDir, `seg_${index}.mp4`);
  const segment = selectedShotSegment(shot);
  const start = segment?.start ?? 0;
  const dur = effectiveShotDuration(shot, film);
  if (segment !== null) {
    await appendFilmLog(
      id,
      "info",
      `镜头 ${index + 1} 采用选段「${segment.purpose}」：${String(start)}s → ${String(segment.end)}s`,
    );
  }
  const vf = buildSegmentVf({
    duration: dur,
    fadeIn: index === 0 ? FILM_EDGE_FADE_SEC : 0,
    fadeOut: index === shotsCount - 1 ? FILM_EDGE_FADE_SEC : 0,
    fps: film.fps,
    height: size.height,
    highQualityScale: args.upscaleToTarget === true,
    interpolate: args.interpolate,
    width: size.width,
  });
  const shotSize = asRecord(shot.params)?.["size"];
  if (shotSize !== undefined) {
    const shotRatio = toSizeSpec(shotSize).ratio;
    const filmRatio = toSizeSpec(film.size).ratio;
    if (shotRatio !== filmRatio) {
      await appendFilmLog(
        id,
        "warn",
        `镜头 ${index + 1} 画幅比例 ${shotRatio} 与成片 ${filmRatio} 不一致，合成时将加黑边兜底；建议按成片画幅重新生成该镜`,
      );
    }
  }
  const res = await runFFmpeg(
    buildNormalizeArgs({
      clip,
      encodeProfile: args.encodeProfile,
      vf,
      dur,
      out: segOut,
      start,
      srtPath: null,
    }),
    tmpDir,
  );
  if (res.code !== 0) {
    throw new Error(
      `镜头 ${index + 1} 归一化失败：${clampText(res.stderr, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
    );
  }
  await appendFilmLog(id, "info", `镜头 ${index + 1}/${shotsCount} 已就绪`);
  return dur;
}

export async function renderNormalizedShots(args: {
  cwd: string;
  encodeProfile?: FilmEncodeProfileId | undefined;
  film: ComposeFilmRow;
  id: string;
  interpolate?: boolean | undefined;
  shots: Array<ComposeShotRow>;
  size: ComposeSizeDims;
  tmpDir: string;
  upscaleToTarget?: boolean | undefined;
}): Promise<string> {
  const { cwd, encodeProfile, film, id, interpolate, shots, size, tmpDir, upscaleToTarget } = args;
  const durations: Array<number> = [];
  for (const [index, shot] of shots.entries()) {
    durations.push(
      await renderOneShot({
        cwd,
        encodeProfile,
        film,
        id,
        index,
        interpolate,
        shot,
        shotsCount: shots.length,
        size,
        tmpDir,
        upscaleToTarget,
      }),
    );
  }
  const boundaries = planBoundaryTransitions(shots);
  for (const [index, boundary] of boundaries.entries()) {
    if (boundary.forcedCutByContinuity) {
      await appendFilmLog(
        id,
        "info",
        `镜头 ${index + 1} → ${index + 2} 属于尾帧接力链，转场强制为硬切（原 ${boundary.requested}）`,
      );
    }
  }
  return assembleFilmClips({
    durations,
    encodeProfile,
    segPaths: shots.map((_, index) => path.join(tmpDir, `seg_${index}.mp4`)),
    transitions: boundaries.map((boundary) => boundary.effective),
    tmpDir,
  });
}

/** BGM 根内包含校验：形状不安全或越出 films/bgm 时拒绝读取。 */
