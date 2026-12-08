// ── 影片工坊编排器 ─────────────────────────────────
// 一键完整影片管线：剧本 → 自动分镜（镜头）→ 逐镜视频生成（复用 ComfyUI 视频工作流）
//  → ffmpeg 拼接（+ 字幕 / BGM）→ 一部成片。
// 每个镜头走与手动「视频」页签同一条库工作流链（工作流库 id + 封装），所以不需要任何内置模板。

import { TRPCError } from "@trpc/server";
import { clamp } from "~/lib/clamp";
import "server-only";
import { db } from "~/lib/db";
import {
  filmRepository,
  filmShotRepository,
  skillRepository,
  workflowTemplateRepository,
} from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { logger } from "~/lib/core/logger";
import { characterListSchema, isProjectType } from "~/lib/workshop/types";
import type { Shot } from "~/lib/workshop/types";
import { asRecord } from "~/lib/is-record";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import {
  lipSyncFallbackNotice,
  lipSyncWorkflowTemplate,
  shouldUseLipSyncChannel,
} from "~/server/workshop/comfyui";
import { parseIdeaToScenes } from "~/lib/workshop/script-parser";
import { FILM_COMPOSE_SIZE, NATIVE_SHOT_VIDEO_SIZE, shotSizeFor } from "~/lib/film/film-size";
import { z } from "zod";
import { getLLMConfig, completeLLMStructured } from "~/lib/llm/server";
import { errorText } from "~/lib/error-message";
/* 镜头尺寸表达 → 像素的折算在读载荷时还要用（合成那半段搬到 compose-film.ts 了）。 */
import { toSizeSpec } from "~/lib/media/size-presets";
/* 行日志那一份两侧（编排与监看）都要用，所以它在 film-log.ts 这个叶子上。 */
import { appendFilmLog } from "./film-log";
import { resolveFilmFirstFrame } from "./first-frame";
import { extractTailFrameUrl } from "./tail-frame";
import { resolveVoice, ttsParamsOf, type VoiceBinding } from "./voice-track";
import { coverageOrderIssues, coveragePromptSuffix } from "~/lib/workshop/coverage";
import { ensureShotAudio, prepareShotAudio } from "./audio-task";
import { createLipSyncVideoTask } from "./lip-sync-task";
import {
  buildSelectionLog,
  selectionCandidatesOf,
  selectionSummary,
  type SelectionLog,
  type SelectionSource,
} from "~/lib/production/selection-log";
/* 监看（无响应看门狗 / 超时收口 / 重启恢复扫描）在 film-watch.ts，这里只取入口。 */
import { watchFilm } from "./film-watch";

export type FilmShotInput = {
  /** 跨镜五锚（ISSUE #5304）：随镜头落 params，合成前逐字核对相邻镜的一致性。 */
  anchors?: unknown;
  /** 逐镜配音产物地址（ISSUE #5213）：落 params.audioPath，成片合成混入对白轨。 */
  audioUrl?: string;
  /** 机位覆盖（ISSUE #5297）：基础动作片段地址 + 机位预设。 */
  coverageFrom?: string;
  coveragePreset?: string;
  /** 角色台词（工坊 Shot.dialogue）：字幕与后续配音的唯一源，落 params.dialogue。 */
  dialogue?: string;
  /** 镜头时长（秒，工坊 Shot.duration）；缺省按 frames / fps 折算。 */
  duration?: number;
  /** 工坊阶段④定稿的镜头图（ISSUE #5141）：进 params.firstFrame，视频首帧不再另合成。 */
  firstFrame?: string;
  heading?: string;
  negative?: string;
  order: number;
  prompt: string;
  /** 生成选段（ISSUE #5299）：随镜头落 params，合成按第一段裁剪。 */
  segments?: unknown;
  /** 工作流选型决策日志（ISSUE #5278）：随 params 落库，复盘时回答「用了什么/花了多少」。 */
  selection?: SelectionLog;
  /** 关联的统一镜头 id（Phase 5 逐镜回写用）；自由建片（剧本自解析）时无来源，留空。 */
  shotId?: string;
  /** 跨镜接力的上一镜片段地址（ISSUE #5212）：生成时抽尾帧当本镜首帧。 */
  tailFrameFrom?: string;
  /** 已归一的逐镜声音绑定（ISSUE #5213）：随 params 落库，供 TTS 与换集复用。 */
  voice?: VoiceBinding;
};

export type CreateFilmInput = {
  bgmName?: string | null;
  fps?: number;
  framesPerShot?: number;
  /** 文生视频镜头合成首帧用的**图类工作流 id**；镜头自带首帧时不需要。 */
  imageWorkflowId?: string | null;
  /** 视觉圣经的禁止项，追加到每镜负向提示词（与 FILM_NEGATIVE 基底并列）。 */
  negativeExtra?: string | null;
  script: string;
  /** 成片画幅（尺寸表达：比例 + 分辨率 / 比例 + 百万像素 + 倍数）。缺省走视频
   *  场景 16:9 1k；仍传 "1280x720" 这类老字符串时由 `toSizeSpec` 归一。 */
  size?: unknown;
  styleSlug?: string | null;
  subtitleOn?: boolean;
  title: string;
  /** 逐镜对白用的 T2S 工作流 id（ISSUE #5244）；不配则只出字幕不出配音。 */
  ttsWorkflowId?: string | null;
  type?: string;
  userId: string;
  /** 逐镜生成用的**工作流库视频工作流 id**（本地链路唯一来源，内置模板已移除）。 */
  videoWorkflowId?: string | null;
  /** 系列视觉圣经（ISSUE #5283）：跨镜共用的色板 / 光线 / 材质 / 禁止清单，随逐镜提示词下发。 */
  visualBible?: string | null;
  /** 词级字幕开关（ISSUE #5277）。 */
  wordSubtitleOn?: boolean;
  /** 选型来源（ISSUE #5278）：用户指定或推荐包导入，默认用户。 */
  workflowSource?: SelectionSource;
};

const FILM_NEGATIVE =
  "low quality, blurry, deformed, watermark, text, distorted, extra limbs, bad anatomy";

const CAMERA_KEYWORDS = [
  "cinematic wide shot",
  "medium shot, waist-up",
  "close-up, detailed face",
  "extreme wide shot, epic scale",
  "low angle shot",
  "high angle shot",
  "tracking shot, dynamic motion",
  "slow drift, dreamy atmosphere",
];

// ── logging ────────────────────────────────────────────────
/** unknown → string：与原 `String(x)` / 模板插值行为逐值一致。 */
const toStr = (v: unknown): string => String(v);

// production.shots 是 JSON 列（unknown）：只判「是数组」这层，元素形状由写入端
// 保证、读侧 draft-integrity 判（认不出就丢等于静默删数据）。
function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

// 执行进度的 resultImages 是 JSON 列（unknown）：只判「是数组」这层，
// 元素字段（mediaType / localPath）按可选字段读，不认的形状回落空数组。

// ── script → storyboard ────────────────────────────────────
const ShotSchema = z.object({
  heading: z.unknown(),
  action: z.unknown(),
  dialogue: z.unknown(),
  shotCount: z.unknown(),
});

async function expandScriptLLM(raw: string): Promise<
  Array<{
    action: string;
    dialogue: string;
    heading: string;
    shotCount: number;
  }>
> {
  // 结构化 JSON 解析：低温度（code 任务）+ Zod 校验，避免手写正则/JSON.parse 不稳。
  const cfg = await getLLMConfig({ taskType: "code" });

  const sys =
    "你是一个影视分镜助手。用户会给出一段创意 / 剧本 / 一句话。请把它拆分成分镜场景，" +
    "每个场景给出标题、画面动作描述、台词旁白、建议镜头数(shotCount 1-4)。只输出 JSON 数组，" +
    '不要解释，格式：[{"heading":"场景1","action":"画面描述","dialogue":"台词","shotCount":2}]';

  const shots = await completeLLMStructured(
    cfg,
    [
      { role: "system", content: sys },
      { role: "user", content: raw },
    ],
    z.array(ShotSchema),
  );

  return shots.map((rec) => ({
    heading: toStr(rec.heading ?? "场景"),
    action: toStr(rec.action ?? raw),
    dialogue: toStr(rec.dialogue ?? ""),
    shotCount: clamp(Number(rec.shotCount ?? 2) || 2, 1, 4),
  }));
}

/** 把原始剧本变成有序的镜头提示词列表。 */
async function parseScriptToShots(
  raw: string,
  type: string,
  stylePrompt?: string,
  styleNegative?: string,
): Promise<Array<FilmShotInput>> {
  let scenes: Array<{ action: string; heading: string; shotCount: number }>;
  try {
    const expanded = await expandScriptLLM(raw);
    scenes = expanded.map((expanded) => ({
      heading: expanded.heading,
      action: expanded.action,
      shotCount: expanded.shotCount,
    }));
  } catch {
    // 离线兜底 —— 复用工坊解析器
    const sc = parseIdeaToScenes(raw, {
      title: "",
      // type 是外来字符串：不在词表回落 "short_video"（parseIdeaToScenes 的既定默认）。
      type: isProjectType(type) ? type : "short_video",
      tone: "",
      logline: "",
    });
    scenes = sc.map((scene) => ({
      heading: scene.heading,
      action: `${scene.action}${scene.dialogue ? ` ${scene.dialogue}` : ""}`,
      shotCount: scene.shotCount,
    }));
  }

  const shots: Array<FilmShotInput> = [];
  let order = 0;
  for (const sc of scenes) {
    for (let i = 0; i < sc.shotCount; i++) {
      const cam = CAMERA_KEYWORDS[order % CAMERA_KEYWORDS.length];
      const base = sc.action.trim() || raw.trim();
      const parts = [base, cam];
      if (stylePrompt !== undefined && stylePrompt !== "") {
        parts.push(stylePrompt);
      }
      const prompt = parts.filter(Boolean).join(", ");
      const negative = [FILM_NEGATIVE, styleNegative].filter(Boolean).join(", ");
      shots.push({
        order: order++,
        heading: sc.heading,
        prompt,
        negative,
      });
    }
  }
  return shots.length ? shots : [{ order: 0, heading: "镜头 1", prompt: raw.trim() }];
}

// ── create ─────────────────────────────────────────────────
/** 落库一份成片 + 其镜头行。`createFilm`（剧本自解析）与 `createFilmFromProject`
 *  （读统一项目 Shot[]）共用的唯一落点 —— 逐镜 params 的折算只此一处（§12.12）。 */
async function persistFilmWithShots(args: {
  bgmName?: string | null;
  fps: number;
  framesPerShot: number;
  imageWorkflowId: string;
  projectId?: string | null;
  script: string;
  shotInputs: Array<FilmShotInput>;
  sizeSpec: unknown;
  styleSlug?: string | null;
  subtitleOn: boolean;
  title: string;
  ttsWorkflowId?: string | null;
  type: string;
  userId: string;
  videoWorkflowId: string;
  wordSubtitleOn?: boolean;
}): Promise<string> {
  return db.transaction(
    async (tx) => {
      const film = await filmRepository.create(
        {
          userId: args.userId,
          projectId: args.projectId ?? null,
          title: args.title,
          script: args.script,
          type: args.type,
          styleSlug: args.styleSlug ?? null,
          size: JSON.stringify(args.sizeSpec),
          fps: args.fps,
          framesPerShot: args.framesPerShot,
          subtitleOn: args.subtitleOn,
          wordSubtitleOn: args.wordSubtitleOn ?? false,
          bgmName: args.bgmName ?? null,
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
          params: {
            frames: args.framesPerShot,
            fps: args.fps,
            /* 时长口按秒、帧数口按帧：两种单位都随任务落库（ISSUE #5139），
             * 端口挑自己认的那个，监看侧算 -t / 字幕也用同一份秒值。 */
            duration: shot.duration ?? args.framesPerShot / args.fps,
            /* 台词随镜头落 params（ISSUE #5210）：字幕烧录与 SRT 导出都读这一份，
             * 不再让 heading/prompt 冒充对白。 */
            ...(shot.dialogue === undefined || shot.dialogue === ""
              ? {}
              : { dialogue: shot.dialogue }),
            /* 单镜画幅用场景无关档（ISSUE #5138）：出图与视频两侧算出同一组宽高。 */
            size: shotSizeFor(args.sizeSpec),
            videoWorkflowId: args.videoWorkflowId,
            imageWorkflowId: args.imageWorkflowId,
            /* TTS 工作流 id（ISSUE #5244）：逐镜对白任务从 params 读它，不另起配置面。 */
            ttsWorkflowId: args.ttsWorkflowId ?? "",
            /* 选型决策日志（ISSUE #5278）：只留痕，不改变实际使用的工作流。 */
            ...(shot.selection === undefined ? {} : { selection: shot.selection }),
            ...(shot.firstFrame === undefined || shot.firstFrame === ""
              ? {}
              : { firstFrame: shot.firstFrame }),
            ...(shot.tailFrameFrom === undefined || shot.tailFrameFrom === ""
              ? {}
              : { tailFrameFrom: shot.tailFrameFrom }),
            /* 跨镜五锚（ISSUE #5304）：有锚才落库，合成前逐字核对相邻镜。 */
            ...(shot.anchors === undefined ? {} : { anchors: shot.anchors }),
            /* 生成选段（ISSUE #5299）：有选段才落库，合成时按第一段裁剪。 */
            ...(shot.segments === undefined ? {} : { segments: shot.segments }),
            /* 机位覆盖（ISSUE #5297）：来源片段与机位预设随镜头落库。 */
            ...(shot.coverageFrom === undefined || shot.coverageFrom === ""
              ? {}
              : { coverageFrom: shot.coverageFrom }),
            ...(shot.coveragePreset === undefined || shot.coveragePreset === ""
              ? {}
              : { coveragePreset: shot.coveragePreset }),
            /* 逐镜配音（ISSUE #5213）：声音绑定与 TTS 载荷在建片时算一次落 params；
             * 已有配音产物的镜头把地址一并落库，成片合成据此混入对白轨。 */
            ...(shot.voice === undefined
              ? {}
              : {
                  voice: shot.voice,
                  ttsParams: ttsParamsOf({
                    dialogue: shot.dialogue ?? "",
                    voice: shot.voice,
                  }),
                }),
            ...(shot.audioUrl === undefined || shot.audioUrl === ""
              ? {}
              : { audioPath: shot.audioUrl }),
          },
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

export async function createFilm(input: CreateFilmInput) {
  /* 成片画幅按尺寸表达存（数据库那一列是文本，存 JSON）；镜头侧存同一份尺寸表达
   * （工作流库工作流由封装层逐端口派值，不再折算成 "WxH"）。 */
  const sizeSpec = toSizeSpec(input.size ?? FILM_COMPOSE_SIZE);
  const fps = input.fps ?? 16;
  const framesPerShot = input.framesPerShot ?? 49;

  let stylePrompt: string | undefined;
  let styleNegative: string | undefined;
  if (input.styleSlug !== undefined && input.styleSlug !== null && input.styleSlug !== "") {
    const skill = await skillRepository.findBySlug(input.styleSlug);
    if (skill) {
      stylePrompt = skill.promptTemplate || undefined;
      styleNegative = skill.negativePrompt ?? undefined;
    }
  }

  /* 视觉圣经（ISSUE #5283）与风格锚同层汇入：风格锚给「画风」，视觉圣经给「这部剧的规矩」，
   * 二者都不是新的提示词通道，只是 parseScriptToShots 已有的 stylePrompt/styleNegative 入参。 */
  if (
    input.visualBible !== undefined &&
    input.visualBible !== null &&
    input.visualBible.trim() !== ""
  ) {
    stylePrompt = [stylePrompt, input.visualBible.trim()].filter(Boolean).join(", ");
  }
  if (
    input.negativeExtra !== undefined &&
    input.negativeExtra !== null &&
    input.negativeExtra.trim() !== ""
  ) {
    styleNegative = [styleNegative, input.negativeExtra.trim()].filter(Boolean).join(", ");
  }

  const shots = await parseScriptToShots(
    input.script,
    input.type ?? "short_video",
    stylePrompt,
    styleNegative,
  );

  const selection = await selectionFor({
    fps,
    frames: framesPerShot,
    size: JSON.stringify(sizeSpec),
    source: input.workflowSource ?? "user",
    userId: input.userId,
    workflowId: input.videoWorkflowId ?? "",
  });

  const filmId = await persistFilmWithShots({
    userId: input.userId,
    title: input.title,
    script: input.script,
    type: input.type ?? "short_video",
    styleSlug: input.styleSlug ?? null,
    sizeSpec,
    fps,
    framesPerShot,
    subtitleOn: input.subtitleOn ?? true,
    bgmName: input.bgmName ?? null,
    videoWorkflowId: input.videoWorkflowId ?? "",
    imageWorkflowId: input.imageWorkflowId ?? "",
    ttsWorkflowId: input.ttsWorkflowId ?? null,
    wordSubtitleOn: input.wordSubtitleOn,
    shotInputs: shots.map((shot) => ({ ...shot, selection: selection ?? undefined })),
  });

  await appendFilmLog(filmId, "success", `已生成分镜，共 ${shots.length} 个镜头`);
  if (selection !== null) {
    await appendFilmLog(filmId, "info", selectionSummary(selection));
  }
  return { id: filmId, shots: shots.length };
}

export type CreateFilmFromProjectInput = {
  bgmName?: string | null;
  fps?: number;
  framesPerShot?: number;
  /** 文生视频镜头合成首帧用的图类工作流 id。 */
  imageWorkflowId?: string | null;
  /** 统一项目 id（proj_*）；镜头取自该项目的 production.shots。 */
  projectId: string;
  /** 只生成指定镜头（逐镜 retake）：缺省 = 全部镜头。 */
  shotIds?: Array<string>;
  size?: unknown;
  subtitleOn?: boolean;
  title?: string;
  /** 逐镜对白用的 T2S 工作流 id（ISSUE #5244）。 */
  ttsWorkflowId?: string | null;
  type?: string;
  userId: string;
  /** 逐镜生成用的工作流库视频工作流 id（本地链路唯一来源）。 */
  videoWorkflowId?: string | null;
  /** 词级字幕开关（ISSUE #5277）。 */
  wordSubtitleOn?: boolean;
  /** 选型来源（ISSUE #5278）。 */
  workflowSource?: SelectionSource;
};

/** 从统一项目的 `production.shots` 直接建片（Phase 5 接入，设计 §6.3）：
 *  工坊已产出的镜头不再走「自建剧本 → LLM 平行分镜」，而是逐条映射为成片镜头。
 *  镜头的 prompt / negative 已是工坊定稿（含风格），这里不二次加工；顺序按镜号 index。 */
export async function createFilmFromProject(input: CreateFilmFromProjectInput) {
  const row = await productionRepository.getForUser(input.userId, input.projectId);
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

  const sizeSpec = toSizeSpec(input.size ?? FILM_COMPOSE_SIZE);
  const fps = input.fps ?? 16;
  const framesPerShot = input.framesPerShot ?? 49;

  /* 角色声音绑定的唯一入口（ISSUE #5213）：草稿里的 characters 是外来 JSON，
   * 用**读侧** schema 收一遍再喂归一器（保留持久化的提示词；写侧 schema 会把
   * 提示词强制清空，ISSUE #5536）；脏数据当没有绑定，不打断建片。 */
  const parsedCharacters = characterListSchema.safeParse(row?.characters);
  const characters = parsedCharacters.success ? parsedCharacters.data : [];

  const shotInputs: Array<FilmShotInput> = shots.map((shot, i) => ({
    order: i,
    shotId: shot.id,
    anchors: shot.anchors ?? undefined,
    heading: shot.sceneHeading || undefined,
    dialogue: shot.dialogue ?? undefined,
    prompt: shot.prompt,
    negative: shot.negativePrompt || undefined,
    /* 工坊阶段④定稿的镜头图直接接到阶段⑤的首帧输入（ISSUE #5141）。 */
    firstFrame: shot.imageUrl ?? undefined,
    /* 跨镜接力：上一镜已有片段才带来源，生成时抽尾帧覆盖首帧（ISSUE #5212）。 */
    tailFrameFrom: (() => {
      const from = shot.continuityFromShotId;
      if (typeof from !== "string" || from === "") {
        return undefined;
      }
      const prev = rawShots.find((candidate) => candidate.id === from);
      return typeof prev?.clipUrl === "string" && prev.clipUrl !== "" ? prev.clipUrl : undefined;
    })(),
    /* 覆盖机位（#5297）：引用同一条已成立的基础动作，换机位重拍；
     * 有覆盖来源时优先于普通尾帧接力，两者不叠加。 */
    coverageFrom: (() => {
      const from = shot.coverageFromShotId;
      if (typeof from !== "string" || from === "") {
        return undefined;
      }
      const prev = rawShots.find((candidate) => candidate.id === from);
      return typeof prev?.clipUrl === "string" && prev.clipUrl !== "" ? prev.clipUrl : undefined;
    })(),
    coveragePreset: shot.coveragePreset ?? undefined,
    segments: shot.segments ?? undefined,
    /* 声音归属：镜头覆写 > 出场角色绑定 > 空绑定（ISSUE #5213）。 */
    voice: resolveVoice(characters, shot.characterIds ?? [], shot.voice),
    audioUrl: shot.audioUrl ?? undefined,
    duration: shot.duration,
  }));

  /* 覆盖顺序（ISSUE #5297）：基础动作必须先于覆盖镜；顺序不对只记 warn，
   * 让用户能看见「先生成基础动作再补机位」的口径，不阻断建片。 */
  for (const issue of coverageOrderIssues(shots)) {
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

  const filmId = await persistFilmWithShots({
    userId: input.userId,
    projectId: input.projectId,
    title: input.title ?? row?.title ?? "未命名成片",
    script: row?.scriptMarkdown ?? "",
    type: input.type ?? row?.type ?? "short_video",
    sizeSpec,
    fps,
    framesPerShot,
    subtitleOn: input.subtitleOn ?? true,
    bgmName: input.bgmName ?? null,
    videoWorkflowId: input.videoWorkflowId ?? "",
    imageWorkflowId: input.imageWorkflowId ?? "",
    ttsWorkflowId: input.ttsWorkflowId ?? null,
    wordSubtitleOn: input.wordSubtitleOn,
    shotInputs: shotInputs.map((shot) => ({ ...shot, selection: selection ?? undefined })),
  });

  await appendFilmLog(filmId, "success", `从项目镜头建片，共 ${shotInputs.length} 个镜头`);
  if (selection !== null) {
    await appendFilmLog(filmId, "info", selectionSummary(selection));
  }
  return { id: filmId, shots: shotInputs.length };
}

// ── 生成一个视频镜头 ──────────────────────────────────────
// 视频这一跳没有内置模板（内置 img2video / txt2video 与 `__PROMPT__` token 替换已移除）：镜头 params
// 必须带**工作流库视频工作流 id**；没有首帧时用同一份 params 的**图类工作流 id** 本地合成一张再喂。
// 种子口径与 Agent 逐镜生图一致：每次自主出图带新随机 seed，且只经「种子」对外参数下发（落已连的
// seed / noise_seed 端口，未连则进 unmatched 用图内 seed），运行期绝不改写工作流节点。
async function generateVideoShot(
  userId: string,
  shot: { negative?: string | null; params?: unknown; prompt: string },
  refs: { projectId?: string | null; shotId?: string | null } = {},
): Promise<{ lipSyncFallback?: string; taskId: string; via: "lipSync" | "i2v" }> {
  // params 是外来 JSON：当成宽松对象读，非对象按空对象处理（各字段仍逐字段 typeof 校验）。
  const params: Record<string, unknown> = asRecord(shot.params ?? {}) ?? {};

  const videoWorkflowId = typeof params.videoWorkflowId === "string" ? params.videoWorkflowId : "";
  /* 口型判据在入口算一次（ISSUE #6262）：只有确定既不接口型、又没有视频工作流时才
   * 报缺工作流——先合成首帧再发现没工作流会白烧一次出图。 */
  const audioPath = typeof params.audioPath === "string" ? params.audioPath : "";
  const lipSyncTemplate = lipSyncWorkflowTemplate();
  const lipSyncFallback = lipSyncFallbackNotice({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  const useLipSync = shouldUseLipSyncChannel({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  if (!useLipSync && !videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }

  const size = toSizeSpec(params.size ?? NATIVE_SHOT_VIDEO_SIZE);

  // inputImage 为 "" 等 falsy 值时仍需走下方合成首帧分支：外来值不是字符串时
  // 也按「没有首帧」回落（既有默认分支），不把脏值原样喂给工作流。
  const rawInputImage = params.inputImage ?? params.firstFrame;
  let inputImage: string = typeof rawInputImage === "string" ? rawInputImage : "";
  /* 工坊定稿的分镜图是 `/api/generated/...` 产物地址（ISSUE #5141）：ComfyUI 的
   * LoadImage 只认 input 目录里的文件名，先落盘读字节再上传，换成上传后的名字。 */
  /* 跨镜接力优先于定稿图（ISSUE #5212）：上一镜片段的尾帧作本镜首帧；
   * 抽帧失败回落定稿图，不阻断生成。 */
  /* 机位覆盖（ISSUE #5297）：基础动作片段优先——从它抽末帧当覆盖镜的视觉锚点，
   * 让同一动作在不同机位有同一姿态起点；抽帧失败回落普通尾帧/定稿图。 */
  const coverageFrom = typeof params.coverageFrom === "string" ? params.coverageFrom : "";
  const relayFrom =
    coverageFrom === ""
      ? typeof params.tailFrameFrom === "string"
        ? params.tailFrameFrom
        : ""
      : coverageFrom;
  if (relayFrom !== "") {
    const tail = await extractTailFrameUrl(relayFrom);
    if (tail !== null) {
      inputImage = tail;
    }
  }
  if (inputImage !== "") {
    inputImage = await resolveFilmFirstFrame(inputImage);
  }

  if (!inputImage) {
    const imageWorkflowId =
      typeof params.imageWorkflowId === "string" ? params.imageWorkflowId : "";
    if (!imageWorkflowId) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "镜头缺少首帧，且没有配置「工作流库图类工作流 id」可用于合成首帧",
      });
    }
    inputImage = await synthesizeFirstFrame({
      userId,
      workflowId: imageWorkflowId,
      prompt: shot.prompt,
      negative: shot.negative ?? undefined,
      size,
      seed: randomSeed(),
    });
  }

  const frames = typeof params.frames === "number" ? params.frames : 81;
  const fps = typeof params.fps === "number" && params.fps > 0 ? params.fps : 16;
  const duration = typeof params.duration === "number" ? params.duration : frames / fps;
  /* 覆盖镜把机位约束接在镜头提示词之后：保留基础动作的站位/方向/服装。 */
  const effectivePrompt =
    coverageFrom === ""
      ? shot.prompt
      : `${shot.prompt}, ${coveragePromptSuffix(params.coveragePreset)}`;
  /* 口型通道（ISSUE #6262）：有对白音轨 + 配了口型工作流时，落一条 API 口型任务；
   * 缺任一项回落工作流库图生视频，并把回落读数交给调用方落日志 / params。 */
  if (useLipSync) {
    const taskId = await createLipSyncVideoTask({
      audioRef: audioPath,
      imageName: inputImage,
      negative: shot.negative ?? undefined,
      params: { duration, fps, frames, size },
      projectId: refs.projectId,
      prompt: effectivePrompt,
      shotId: refs.shotId,
      template: lipSyncTemplate,
      userId,
    });
    return { taskId, via: "lipSync" };
  }

  if (!videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }
  const { taskId } = await createWorkflowRunTask({
    userId,
    workflowId: videoWorkflowId,
    values: {
      prompt: effectivePrompt,
      ...(shot.negative !== null && shot.negative !== "" ? { negativePrompt: shot.negative } : {}),
      firstFrame: inputImage,
      frames,
      /* 秒制时长口拿秒、帧制口拿帧（ISSUE #5139）；两种单位都随载荷下发，
       * 由端口按自己的落点挑，不再把 49 帧当 49 秒。 */
      duration,
      size,
      seed: randomSeed(),
    },
  });

  const result: { lipSyncFallback?: string; taskId: string; via: "lipSync" | "i2v" } = {
    taskId,
    via: "i2v",
  };
  if (lipSyncFallback !== null) {
    result.lipSyncFallback = lipSyncFallback;
  }
  return result;
}

// ── start (autopilot) ───────────────────────────────────────
export async function startFilm(id: string, opts: { skipCompose?: boolean } = {}) {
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

  for (const shot of shots) {
    /* 每轮先重读影片状态（ISSUE #3867）：用户在逐镜提交中途取消（或影片已因
     * 异常离场）时，剩余镜头不再向 ComfyUI 提交——原先不看状态一路提交完，
     * 取消后这些任务照常执行、白烧算力且无人取消。 */
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：提交下一镜之前必须拿到最新状态
    const current = await filmRepository.findById(id);
    if (current?.status !== "GENERATING") {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：退出前留痕
      await appendFilmLog(id, "warn", "影片已不在生成中，停止提交剩余镜头");
      return;
    }
    try {
      /* 口型前置（ISSUE #6262）：配了口型工作流时，先让本镜对白音轨落盘，
       * 再提交视频；TTS 失败 / 超时只记回落提示，视频照走 i2v。 */
      let shotParams = shot.params;
      let audioPrepError = "";
      if (wantLipSync) {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：视频提交前必须拿到本镜音轨
        const prepared = await prepareShotAudio({
          filmId: id,
          params: shot.params,
          shotId: shot.id,
          userId: film.userId,
        });
        if (prepared.audioPath !== "") {
          shotParams = { ...asRecord(shot.params), audioPath: prepared.audioPath };
        } else if (prepared.error !== "") {
          audioPrepError = prepared.error;
        }
      }
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const generated = await generateVideoShot(
        film.userId,
        {
          prompt: shot.prompt,
          negative: shot.negative,
          params: shotParams,
        },
        { projectId: film.projectId, shotId: shot.shotId },
      );
      if (audioPrepError !== "" && generated.via === "i2v") {
        generated.lipSyncFallback = `对白音轨未就绪（${audioPrepError}）⇒ 本镜回落图生视频，口型未同步`;
      }
      const taskId = generated.taskId;
      try {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await filmShotRepository.markQueued(shot.id, taskId);
        /* 片段生成通道留痕（ISSUE #6262）：lipSync = 真喂了音频，i2v = 回落；
         * 有对白没配口型工作流时同一条里带可见回落提示。 */
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：记账后同一镜的通道读数
        await filmShotRepository.patchParams(shot.id, {
          lipSyncNotice: generated.lipSyncFallback ?? "",
          videoVia: generated.via,
        });
        if (generated.lipSyncFallback !== undefined) {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：回落提示要落在该镜日志里
          await appendFilmLog(
            id,
            "warn",
            `镜头 ${shot.order + 1} 口型回落：${generated.lipSyncFallback}`,
          );
        }
        /* 逐镜对白（ISSUE #5244）：有 ttsParams 才起任务，失败只记日志、不改视频镜头态。
         * 口型影片已在视频前等过音轨（上面的 prepareShotAudio），这里不再重复起任务。 */
        if (!wantLipSync) {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：视频任务排队后再起对白任务
          await ensureShotAudio(film.userId, id, shot.id, shot.params);
        }
      } catch (error) {
        /* 记账失败的补偿（ISSUE #3867）：任务行已真实建立、会被执行器领取——
         * 只把镜头标 FAILED 会留下一个照跑的孤儿任务。先取消它再记账。 */
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await filmShotRepository.markFailed(shot.id);
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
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
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await appendFilmLog(
          id,
          "error",
          `${errorText(error, `镜头 ${shot.order + 1} 记账失败`)}（已补偿取消任务 ${taskId}）`,
        );
      }
    } catch (error) {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await filmShotRepository.markFailed(shot.id);
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await appendFilmLog(id, "error", errorText(error, `镜头 ${shot.order + 1} 提交失败`));
    }
  }

  // 后台监看 → 合成（循环 rejection 的就地收口在 watchFilm 里那道 .catch，#4216；
  // 交接重读段的守卫见 watchFilm 开头，#4220 —— 两段合起来 watchFilm 不 reject）。
  void watchFilm(id, { skipCompose: opts.skipCompose === true });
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
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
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
