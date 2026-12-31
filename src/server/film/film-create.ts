/**
 * `film-create.ts` — 建片：两条入口（剧本自解析 / 统一项目镜头）+ 唯一落库点。
 *
 * 从 `orchestrator.ts` 拆出（那条文件顶到行数硬闸）。逐镜 params 的折算只有
 * `persistFilmWithShots` 一处（两条入口共用），选型留痕只有 `selectionFor` 一处。
 */

import { TRPCError } from "@trpc/server";
import { createId } from "@paralleldrive/cuid2";
import { db } from "~/lib/db";
import {
  filmRepository,
  filmShotRepository,
  workflowTemplateRepository,
} from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { shotSizeFor } from "~/lib/film/film-size";
import {
  DEFAULT_FILM_FRAMES_PER_SHOT,
  DEFAULT_SHOT_GENERATION_FPS,
  filmOutputToSizeSpec,
  normalizeFilmOutputSpec,
  resolveFilmSizeSpec,
} from "~/lib/film/film-output";
import { SHOT_PARAM_KEYS } from "~/lib/film/shot-params";
import type { SizeSpec } from "~/lib/media/size-presets";
import {
  buildSelectionLog,
  selectionCandidatesOf,
  selectionSummary,
  type SelectionLog,
  type SelectionSource,
} from "~/lib/production/selection-log";
import { coverageOrderIssues } from "~/lib/workshop/coverage";
import { appendPromptOnce } from "~/lib/workshop/prompt-builder";
import type { PromptDialect } from "~/lib/workshop/prompt-dialect";
import { characterListSchema } from "~/lib/workshop/types";
import type { Shot } from "~/lib/workshop/types";
import { compileFilmShotPrompt, resolveVideoPromptDialect } from "./film-prompt-dialect";
import { coverageClipUrlOf } from "./film-shot-links";

import { appendFilmLog } from "./film-log";
import { coverageOrderInputOf, planScriptStoryboard } from "./film-script-storyboard";
import type { CreateFilmInput, FilmShotInput, ProjectFilmRow } from "./film-types";
import { resolveVoice, ttsParamsOf } from "./voice-track";
import * as audio from "./film-project-audio-defaults";
import { resolveCreateFilmStyle, resolveProjectPromptExtras } from "./film-create-style";

// production.shots 是 JSON 列（unknown）：只判「是数组」这层，元素形状由写入端
// 保证、读侧 draft-integrity 判（认不出就丢等于静默删数据）。
const isShotArray = (v: unknown): v is Array<Shot> => Array.isArray(v);

// ── create ─────────────────────────────────────────────────
/** 只在值存在时产出一个 params 键；`skipEmpty` 时空串也跳过（历史参数口径）。 */
function optionalParam(key: string, value: unknown, skipEmpty = false): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  if (skipEmpty && value === "") {
    return {};
  }
  return { [key]: value };
}

/** 声音绑定与 TTS 载荷成对落库。 */
function voiceParamsOf(shot: FilmShotInput): Record<string, unknown> {
  if (shot.voice === undefined) {
    return {};
  }
  return {
    voice: shot.voice,
    ttsParams: ttsParamsOf({ dialogue: shot.dialogue ?? "", voice: shot.voice }),
  };
}

/** 逐镜 params 的唯一折算点（建片全路径共用）。 */
function shotParamsOf(args: PersistFilmArgs, shot: FilmShotInput): Record<string, unknown> {
  return {
    frames: args.framesPerShot,
    /* 视频模型仍按 16 fps 生成，成片时间轴按 film.fps（缺省 24）做帧保持。 */
    fps: DEFAULT_SHOT_GENERATION_FPS,
    /* 时长口按秒、帧数口按帧：两种单位都随任务落库，
     * 端口挑自己认的那个，监看侧算 -t / 字幕也用同一份秒值。 */
    duration: shot.duration ?? args.framesPerShot / DEFAULT_SHOT_GENERATION_FPS,
    /* 台词随镜头落 params：字幕烧录与 SRT 导出都读这一份，
     * 不再让 heading/prompt 冒充对白。 */
    ...optionalParam(SHOT_PARAM_KEYS.dialogue, shot.dialogue, true),
    /* 出场角色 id：合成前连续性核对从同一键读取，与 createFilmFromProject 共用约定的键名。 */
    ...optionalParam(SHOT_PARAM_KEYS.characterIds, shot.characterIds),
    /* 场景标识：稳定首帧种子按「角色 + 场景」派生，逐镜覆盖 seed 仍优先。 */
    ...optionalParam(SHOT_PARAM_KEYS.sceneId, shot.sceneId, true),
    ...optionalParam(SHOT_PARAM_KEYS.lipSync, shot.lipSync),
    ...optionalParam(SHOT_PARAM_KEYS.sceneHeading, shot.heading, true),
    ...optionalParam("referenceImages", shot.referenceImages),
    ...optionalParam("referenceRoles", shot.referenceRoles),
    /* 单镜画幅用场景无关档：出图与视频两侧算出同一组宽高。 */
    size: shotSizeFor(args.sizeSpec),
    videoWorkflowId: args.videoWorkflowId,
    imageWorkflowId: args.imageWorkflowId,
    /* TTS 工作流 id：逐镜对白任务从 params 读它，不另起配置面。 */
    ttsWorkflowId: args.ttsWorkflowId ?? "",
    /* 选型决策日志：只留痕，不改变实际使用的工作流。 */
    ...optionalParam("selection", shot.selection),
    ...optionalParam("firstFrame", shot.firstFrame, true),
    /* 跨镜五锚：有锚才落库，合成前逐字核对相邻镜。 */
    ...optionalParam(SHOT_PARAM_KEYS.anchors, shot.anchors),
    /* 生成选段：有选段才落库，合成时按第一段裁剪。 */
    ...optionalParam("segments", shot.segments),
    /* 与下一镜的转场（cut / dissolve / fade）：合成拼装段消费。 */
    ...optionalParam("transition", shot.transition, true),
    /* 尾帧接力链标记：让合成段识别并强制该边界硬切。 */
    ...optionalParam(SHOT_PARAM_KEYS.continuityFromShotId, shot.continuityFromShotId, true),
    /* 机位覆盖：来源片段与机位预设随镜头落库。 */
    ...optionalParam("coverageFrom", shot.coverageFrom, true),
    ...optionalParam("coveragePreset", shot.coveragePreset, true),
    /* 逐镜配音：声音绑定与 TTS 载荷在建片时算一次落 params；
     * 已有配音产物的镜头把地址一并落库，成片合成据此混入对白轨。 */
    ...voiceParamsOf(shot),
    ...optionalParam("audioPath", shot.audioUrl, true),
  };
}

type PersistFilmArgs = {
  bgmFadeIn?: number | undefined;
  bgmFadeOut?: number | undefined;
  bgmLoop?: boolean | undefined;
  bgmName?: string | null | undefined;
  bgmVolume?: number | undefined;
  fps: number;
  framesPerShot: number;
  imageWorkflowId: string;
  lipSyncWorkflowId?: string | null | undefined;
  projectId?: string | null | undefined;
  script: string;
  shotInputs: Array<FilmShotInput>;
  sizeSpec: unknown;
  styleSlug?: string | null | undefined;
  subtitleOn: boolean;
  title: string;
  ttsWorkflowId?: string | null | undefined;
  type: string;
  userId: string;
  videoWorkflowId: string;
  wordSubtitleOn?: boolean | undefined;
};

/** 落库一份成片 + 其镜头行。`createFilm`（剧本自解析）与 `createFilmFromProject`
 *  （读统一项目 Shot[]）共用的唯一落点 —— 逐镜 params 的折算只此一处（§12.12）。 */
async function persistFilmWithShots(args: PersistFilmArgs): Promise<string> {
  return db.transaction(
    async (tx) => {
      const film = await filmRepository.create(
        {
          userId: args.userId,
          projectId: args.projectId ?? null,
          lipSyncWorkflowId: args.lipSyncWorkflowId ?? null,
          title: args.title,
          script: args.script,
          type: args.type,
          styleSlug: args.styleSlug ?? null,
          size: JSON.stringify(args.sizeSpec),
          fps: args.fps,
          framesPerShot: args.framesPerShot,
          subtitleOn: args.subtitleOn,
          wordSubtitleOn: args.wordSubtitleOn ?? true,
          bgmName: args.bgmName ?? null,
          bgmVolume: args.bgmVolume,
          bgmFadeIn: args.bgmFadeIn,
          bgmFadeOut: args.bgmFadeOut,
          bgmLoop: args.bgmLoop,
        },
        tx,
      );
      await filmShotRepository.createMany(
        film.id,
        args.shotInputs.map((shot) => ({
          order: shot.order,
          shotId: shot.shotId ?? null,
          heading: shot.heading ?? null,
          prompt: shot.prompt,
          negative: shot.negative ?? null,
          params: shotParamsOf(args, shot),
        })),
        tx,
      );
      return film.id;
    },
    { behavior: "immediate" },
  );
}

/** 选型留痕（ISSUE #5278）：只记录用户/推荐包已选定的工作流与当时候选，不替用户改选。
 *  工作流库读失败不让建片失败——留痕是增强，不是判据。 */
async function selectionFor(opts: {
  fps: number;
  frames: number;
  size: string;
  source: SelectionSource;
  userId: string;
  workflowId: string;
}): Promise<SelectionLog | null> {
  if (opts.workflowId === "") {
    return null;
  }
  let library: unknown;
  try {
    library = await workflowTemplateRepository.listByUser(opts.userId);
  } catch {
    library = [];
  }
  return buildSelectionLog({
    candidates: selectionCandidatesOf(library),
    cost: { frames: opts.frames, fps: opts.fps, size: opts.size },
    source: opts.source,
    workflowId: opts.workflowId,
  });
}

/** 剧本建片：建工坊项目 → 同一条分镜链规划 → 复用项目建片落库。 */
export async function createFilm(input: CreateFilmInput) {
  /* 成片画幅按尺寸表达存（数据库那一列是文本，存 JSON）；镜头侧存同一份尺寸表达
   * （工作流库工作流由封装层逐端口派值，不再折算成 "WxH"）。 */
  const type = input.type ?? "short_video";
  const { stylePrompt, styleNegative } = await resolveCreateFilmStyle(input);
  const plan = await planScriptStoryboard(input.script, {
    title: input.title,
    type,
    tone: input.tone,
    stylePrompt,
    styleNegative,
    relay: input.relay,
    visualBible: input.visualBible ?? undefined,
    negativeExtra: input.negativeExtra ?? undefined,
  });
  const projectId = `proj_${createId()}`;
  const row: ProjectFilmRow = {
    title: input.title,
    type,
    scriptMarkdown: input.script,
    characters: plan.characters,
    shots: plan.shots,
    visualBible: input.visualBible ?? "",
    negativeExtra: input.negativeExtra ?? "",
  };
  await productionRepository.upsertForUser(input.userId, {
    id: projectId,
    title: input.title,
    type,
    ...(input.tone === undefined ? {} : { tone: input.tone }),
    scriptMarkdown: input.script,
    scenes: plan.scenes,
    characters: plan.characters,
    shots: plan.shots,
  });
  const result = await createFilmFromProject(
    {
      userId: input.userId,
      projectId,
      title: input.title,
      type,
      styleSlug: input.styleSlug ?? null,
      size: input.size,
      fps: input.fps,
      framesPerShot: input.framesPerShot,
      subtitleOn: input.subtitleOn,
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
      visualBible: input.visualBible ?? undefined,
      negativeExtra: input.negativeExtra ?? undefined,
    },
    row,
  );
  if (plan.fallbackReason !== null) {
    await appendFilmLog(
      result.id,
      "warn",
      `分镜模型不可用，已回落离线解析：${plan.fallbackReason}`,
    );
  }
  return result;
}

export type CreateFilmFromProjectInput = {
  bgmFadeIn?: number | undefined;
  bgmFadeOut?: number | undefined;
  bgmLoop?: boolean | undefined;
  bgmName?: string | null | undefined;
  bgmVolume?: number | undefined;
  fps?: number | undefined;
  framesPerShot?: number | undefined;
  /** 文生视频镜头合成首帧用的图类工作流 id。 */
  imageWorkflowId?: string | null | undefined;
  /** 影片级口型工作流 id（工作流库）；缺省回落项目默认 / 全局配置。 */
  lipSyncWorkflowId?: string | null | undefined;
  /** 额外的镜头级负面清单；与项目视觉圣经的 negativeExtra 按传入优先。 */
  negativeExtra?: string | undefined;
  /** 统一项目 id（proj_*）；镜头取自该项目的 production.shots。 */
  projectId: string;
  /** 模型提示词方言（显式覆盖；缺省取视频工作流声明 / 按视频任务推断）。 */
  promptDialect?: PromptDialect | undefined;
  /** 只生成指定镜头（逐镜 retake）：缺省 = 全部镜头。 */
  shotIds?: Array<string> | undefined;
  size?: unknown;
  /** 风格锚 slug（skill 模板）：并入逐镜提示词并落影片 styleSlug。 */
  styleSlug?: string | null | undefined;
  subtitleOn?: boolean | undefined;
  title?: string | undefined;
  /** 逐镜对白用的 T2S 工作流 id。 */
  ttsWorkflowId?: string | null | undefined;
  type?: string | undefined;
  userId: string;
  /** 逐镜生成用的工作流库视频工作流 id（本地链路唯一来源）。 */
  videoWorkflowId?: string | null | undefined;
  /** 视觉圣经；缺省沿用 production.visualBible（会话 meta 写的同一列）。 */
  visualBible?: string | undefined;
  /** 词级字幕开关（ISSUE #5277）。 */
  wordSubtitleOn?: boolean | undefined;
  /** 选型来源（ISSUE #5278）。 */
  workflowSource?: SelectionSource | undefined;
};

/** 组装建片持久化入参（缺省值集中于此，避免主流程圈复杂度超阈）。 */
function buildProjectFilmPersistInput(
  input: CreateFilmFromProjectInput,
  row: ProjectFilmRow | null | undefined,
  resolved: {
    fps: number;
    framesPerShot: number;
    selection: Awaited<ReturnType<typeof selectionFor>>;
    shotInputs: Array<FilmShotInput>;
    sizeSpec: SizeSpec;
    ttsWorkflowId: string | null;
  },
) {
  const bgm = audio.resolveBgm(input);
  return {
    userId: input.userId,
    projectId: input.projectId,
    title: input.title ?? row?.title ?? "未命名成片",
    script: row?.scriptMarkdown ?? "",
    type: input.type ?? row?.type ?? "short_video",
    styleSlug: input.styleSlug ?? null,
    sizeSpec: resolved.sizeSpec,
    fps: resolved.fps,
    framesPerShot: resolved.framesPerShot,
    subtitleOn: input.subtitleOn ?? true,
    ...bgm,
    videoWorkflowId: input.videoWorkflowId ?? "",
    imageWorkflowId: input.imageWorkflowId ?? "",
    ttsWorkflowId: resolved.ttsWorkflowId,
    lipSyncWorkflowId: audio.resolveLipSync(input.lipSyncWorkflowId, row?.workflowDefaults),
    wordSubtitleOn: input.wordSubtitleOn ?? true,
    shotInputs: resolved.shotInputs.map((shot) => ({
      ...shot,
      selection: resolved.selection ?? undefined,
    })),
  };
}

/** 从统一项目的 `production.shots` 直接建片（Phase 5 接入，设计 §6.3）：
 *  工坊已产出的镜头不再走「自建剧本 → LLM 平行分镜」，而是逐条映射为成片镜头。
 *  镜头的 prompt / negative 已是工坊定稿（含风格），这里不二次加工；顺序按镜号 index。 */
export async function createFilmFromProject(
  input: CreateFilmFromProjectInput,
  preloadedRow?: ProjectFilmRow | null,
) {
  const row =
    preloadedRow === undefined
      ? await productionRepository.getForUser(input.userId, input.projectId)
      : preloadedRow;
  const rawShots = row && isShotArray(row.shots) ? row.shots : [];
  const only = input.shotIds;
  const shots = [...rawShots]
    .filter((shot) => only === undefined || only.includes(shot.id))
    .sort((a, b) => a.index - b.index);
  if (!shots.length) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该项目还没有镜头，请先在工坊产出镜头再成片",
    });
  }

  const projectOutput = normalizeFilmOutputSpec(row?.output);
  const sizeSpec =
    input.size === undefined
      ? filmOutputToSizeSpec(projectOutput)
      : resolveFilmSizeSpec(input.size);
  const fps = input.fps ?? projectOutput.fps;
  const framesPerShot = input.framesPerShot ?? DEFAULT_FILM_FRAMES_PER_SHOT;
  const ttsWorkflowId = audio.resolveTtsWorkflowId(input.ttsWorkflowId, row?.workflowDefaults);

  /* 角色声音绑定的唯一入口（ISSUE #5213）：草稿里的 characters 是外来 JSON，
   * 用**读侧** schema 收一遍再喂归一器（保留持久化的提示词；写侧 schema 会把
   * 提示词强制清空，ISSUE #5536）；脏数据当没有绑定，不打断建片。 */
  const parsedCharacters = characterListSchema.safeParse(row?.characters);
  const characters = parsedCharacters.success ? parsedCharacters.data : [];
  const { visualBible, negativeExtra } = await resolveProjectPromptExtras(input, row);
  const promptDialect = await resolveVideoPromptDialect(input);

  const shotInputs: Array<FilmShotInput> = shots.map((shot, i) => {
    /* production.shots 是外部 JSON：历史行可能缺 characterIds；`?? []` 是读侧防御。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部 JSON 的读侧防御
    const characterIds = shot.characterIds ?? [];
    return {
      order: i,
      shotId: shot.id,
      anchors: shot.anchors ?? undefined,
      characterIds,
      sceneId: shot.sceneId || undefined,
      lipSync: shot.lipSync,
      referenceImages: shot.referenceImages,
      referenceRoles: shot.referenceRoles,
      transition: shot.transition ?? undefined,
      continuityFromShotId:
        typeof shot.continuityFromShotId === "string" && shot.continuityFromShotId !== ""
          ? shot.continuityFromShotId
          : undefined,
      heading: shot.sceneHeading || undefined,
      dialogue: shot.dialogue ?? undefined,
      prompt: compileFilmShotPrompt({
        characters,
        characterIds,
        dialect: promptDialect.dialect,
        meta: { negativeExtra, visualBible },
        shot,
      }),
      negative: appendPromptOnce(shot.negativePrompt, negativeExtra) || undefined,
      /* 工坊阶段④定稿的镜头图直接接到阶段⑤的首帧输入（ISSUE 5141）。 */
      firstFrame: shot.imageUrl ?? undefined,
      /* 覆盖机位（ISSUE 5297）：引用同一条已成立的基础动作，换机位重拍；
       * 有覆盖来源时优先于普通尾帧接力，两者不叠加。 */
      coverageFrom: coverageClipUrlOf(shot, rawShots),
      coveragePreset: shot.coveragePreset ?? undefined,
      segments: shot.segments ?? undefined,
      /* 声音归属：镜头覆写 > 出场角色绑定 > 空绑定（ISSUE 5213）。 */
      voice: resolveVoice(characters, characterIds, shot.voice),
      audioUrl: shot.audioUrl ?? undefined,
      duration: shot.duration,
    };
  });

  /* 覆盖顺序（ISSUE #5297）：基础动作必须先于覆盖镜；顺序不对只记 warn，
   * 让用户能看见「先生成基础动作再补机位」的口径，不阻断建片。 */
  for (const issue of coverageOrderIssues(coverageOrderInputOf(shots))) {
    logger.warn(`[film] ${issue}`);
  }

  const selection = await selectionFor({
    fps,
    frames: framesPerShot,
    size: JSON.stringify(sizeSpec),
    source: input.workflowSource ?? "user",
    userId: input.userId,
    workflowId: input.videoWorkflowId ?? "",
  });

  const filmId = await persistFilmWithShots(
    buildProjectFilmPersistInput(input, row, {
      fps,
      framesPerShot,
      selection,
      shotInputs,
      sizeSpec,
      ttsWorkflowId,
    }),
  );

  await appendFilmLog(filmId, "success", `从项目镜头建片，共 ${shotInputs.length} 个镜头`);
  if (selection !== null) {
    await appendFilmLog(filmId, "info", selectionSummary(selection));
  }
  return { id: filmId, shots: shotInputs.length };
}
