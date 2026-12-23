// ── 生图 / 视频提交与轮询 / 成片合成（#6444 从 `orchestrator.ts` 拆出）──
// 三个外部通道（本机 ComfyUI、API 中继、成片 ffmpeg）的编排入口，共用核心里的
// 会话锁、变更基线与远端任务号解析。

// 供 MCP 工具与（未来的）界面共享调用。仅依赖本目录下的本地模块 +
// 纯函数模块（script-parser / script-parse / prompt-builder），不触碰
// `server-only` / `~/env`，故 stdio 与 Next HTTP 双 transport 共用。
import type { ProjectMeta } from "~/lib/workshop/types";
import { advancePipelineStage } from "~/lib/workshop/types";
import {
  appendPromptOnce,
  buildCharacterNegative,
  buildCharacterPrompt,
} from "~/lib/workshop/prompt-builder";
import { sizeSpecToWxH, type SizeSpec } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import {
  generateImageViaApi,
  pollVideoViaApi,
  resolveMediaDataUrl,
  submitVideoViaApi,
} from "./api-channel";
import { generateImageViaComfyUI, submitVideoViaComfyUI } from "./comfyui";
import { buildCompositionPlan, writeCompositionPlan, type CompositionPlan } from "./final-compose";
import * as repo from "./repository";
import { extractRemoteTaskId, load, sessionMutationMutex } from "./orchestrator-core";
import { withLiveActivity } from "./orchestrator-activity";
import { extractRelayFrameDataUrl } from "./tail-relay";
import type { WorkshopSessionState } from "./types";

// ── 阶段 4：生图 ───────────────────────────────────────────────

export type GenerateImageInput = {
  channel?: "api" | "comfyui";
  characterId?: string;
  /** 显式重跑（ISSUE #3852）：镜头已有产物时，缺省直接返回既有图片，
   *  不重复执行外部生图调用。 */
  force?: boolean;
  negative?: string;
  /** 覆盖镜头 / 角色的默认提示词。 */
  prompt?: string;
  /** 固定 seed（可复现）；缺省随机，回包带本次实际 seed。 */
  seed?: number;
  shotId?: string;
  /** 尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数，见 `lib/size-presets`）。
   *  缺省各通道按自己的默认档走。调用方（MCP）若仍按老口径给 "1024x1024"，
   *  由边界用 `toSizeSpec` 归一。 */
  size?: SizeSpec;
};

type ShotRecord = WorkshopSessionState["shots"][number];
type CharacterRecord = WorkshopSessionState["characters"][number];

function findImageTarget(state: WorkshopSessionState, input: GenerateImageInput) {
  const shot =
    input.shotId === undefined ? undefined : state.shots.find((s) => s.id === input.shotId);
  const character =
    input.characterId === undefined
      ? undefined
      : state.characters.find((c) => c.id === input.characterId);
  return { character, shot };
}

function existingShotImageUrl(
  input: GenerateImageInput,
  shot: ShotRecord | undefined,
): string | undefined {
  const imageUrl = shot?.imageUrl;
  if (input.force === true || imageUrl === undefined || imageUrl === "") {
    return undefined;
  }
  return imageUrl;
}

function resolveImagePrompt(
  input: GenerateImageInput,
  shot: ShotRecord | undefined,
  character: CharacterRecord | undefined,
  meta: ProjectMeta,
): { negative?: string; prompt: string } {
  if (shot !== undefined) {
    const negative = appendPromptOnce(
      input.negative ?? (shot.negativePrompt || ""),
      meta.negativeExtra,
    );
    return {
      negative: negative || undefined,
      prompt: appendPromptOnce(input.prompt ?? (shot.prompt || shot.description), meta.visualBible),
    };
  }
  if (character !== undefined) {
    const negative = appendPromptOnce(
      input.negative ?? (buildCharacterNegative(character, undefined, meta) || ""),
      meta.negativeExtra,
    );
    return {
      negative: negative || undefined,
      prompt: appendPromptOnce(
        input.prompt ?? buildCharacterPrompt(character, undefined, meta),
        meta.visualBible,
      ),
    };
  }
  throw new Error("generateImage 需要有效的 shotId 或 characterId");
}

function applyGeneratedImage(
  shot: ShotRecord | undefined,
  character: CharacterRecord | undefined,
  prompt: string,
  url: string,
): void {
  if (shot !== undefined) {
    shot.imageUrl = url;
    shot.status = "done";
    return;
  }
  if (character !== undefined) {
    character.positivePrompt = prompt;
  }
}

async function generateImageViaApiChannel(
  input: GenerateImageInput,
  prompt: string,
  negative: string | undefined,
): Promise<string> {
  /* 尺寸换算用**生效的那份**表：现读项目默认 + 本机覆盖，
   * 与设置页 / 界面控件同源 —— 设置里改过的表在出图链路真的生效。 */
  const sizeTable = await loadSizePresetTable();
  return generateImageViaApi({
    prompt,
    negative,
    /* 上游 images/generations 只认 "WxH" —— 尺寸表达在**外部 wire** 边界折算。 */
    ...(input.size ? { size: sizeSpecToWxH(input.size, "image", sizeTable) } : {}),
  });
}

async function generateImageImpl(id: string, input: GenerateImageInput) {
  const { state, baseline } = await load(id);
  const channel = input.channel ?? "api";
  const { shot, character } = findImageTarget(state, input);
  /* 幂等闸（ISSUE #3852）：镜头已有产物时，重试 / 二次指令不再重复执行外部
   * 生图调用（重复费用 / GPU），也不再用新结果覆盖旧产物引用。角色卡不落
   * 产物字段，无此闸。会话锁（sessionMutationMutex）保证闸与外部调用之间
   * 没有并发插队 —— 锁内重读到的必是最新状态。 */
  const existingUrl = existingShotImageUrl(input, shot);
  if (existingUrl !== undefined) {
    return { url: existingUrl, channel };
  }
  const { prompt, negative } = resolveImagePrompt(input, shot, character, state.meta);
  if (channel === "comfyui") {
    const result = await generateImageViaComfyUI({
      prompt,
      negative,
      seed: input.seed,
      size: input.size,
      sessionId: id,
    });
    applyGeneratedImage(shot, character, prompt, result.url);
    await repo.updateState(id, state, baseline);
    return { url: result.url, channel: "comfyui", seed: result.seed };
  }
  const url = await generateImageViaApiChannel(input, prompt, negative);
  applyGeneratedImage(shot, character, prompt, url);
  await repo.updateState(id, state, baseline);
  return { url };
}

export async function generateImage(id: string, input: GenerateImageInput) {
  return withLiveActivity(id, { kind: "render_images", label: "正在生成图片" }, () =>
    sessionMutationMutex.run(id, () => generateImageImpl(id, input)),
  );
}

// ── 阶段 5：生视频 ─────────────────────────────────────────────

export type SubmitVideoInput = {
  channel?: "api" | "comfyui";
  /** 尾帧接力：用来源镜头已生成片段的尾帧当本镜首帧（生成本镜时即抽帧，不靠模型自觉）。
   *  缺省回落镜头上分镜定稿存的 continuityFromShotId；抽帧失败回落定稿首帧并在回包注明。 */
  continuityFromShotId?: string;
  /** 片段时长（秒），两通道同语义：api 直接透传（上游 / 统一输入 consumption），
   *  comfyui 需模板含 {{duration}} 占位。缺省沿用上游 / 模板默认。 */
  duration?: number;
  /** 显式重跑（ISSUE #3852）：镜头已有产物或在跑的异步任务时，缺省直接返回
   *  既有引用，不重复提交外部计费调用。 */
  force?: boolean;
  fps?: number;
  frames?: number;
  negative?: string;
  prompt?: string;
  /** 随机种子：api 填了才透传上游；comfyui 需模板含 {{seed}} 占位。 */
  seed?: number;
  shotId: string;
  /** 画幅（比例 + 像素档，视频场景尺寸表折算）：api 折成 "WxH" 透传，
   *  comfyui 折成 {{width}}/{{height}} 注入。缺省不注入（模板 / 上游默认继续生效）。 */
  size?: SizeSpec;
  useFirstFrame?: boolean;
  /** 逐镜口型通道开关（ISSUE #6262）：缺省 = 有对白音轨且配了口型工作流就走；
   *  false = 本镜强制走常规图生视频（不喂音频）。 */
  useLipSync?: boolean;
};

/** impl 里解析一次、两个通道分支共用的首帧读数。 */
type VideoFirstFrame = { continuityNotice?: string; firstFrameDataUrl?: string };

/** 尾帧接力的首帧读数（两通道共用，impl 里解析一次）：来源镜头有已完成片段 ⇒
 *  抽其尾帧当本镜首帧（生成本镜时真接上，不靠模型自觉）；无片段 / 抽帧失败 ⇒
 *  回落定稿首帧（useFirstFrame 语义），并在回包注明，不静默。 */
async function resolveContinuityFrame(
  state: WorkshopSessionState,
  shot: ShotRecord,
  input: SubmitVideoInput,
): Promise<VideoFirstFrame> {
  const continuityId = input.continuityFromShotId ?? shot.continuityFromShotId;
  let relayFrameDataUrl: string | undefined;
  let continuityNotice: string | undefined;
  if (continuityId !== undefined && continuityId !== "" && continuityId !== shot.id) {
    const sourceClip = state.shots.find((s) => s.id === continuityId)?.clipUrl ?? "";
    if (sourceClip === "" || sourceClip.startsWith("task:")) {
      continuityNotice = `尾帧接力：来源镜头 ${continuityId} 尚无已完成片段 ⇒ 回落定稿首帧（或模板默认首帧）。`;
    } else {
      const tail = await extractRelayFrameDataUrl(sourceClip);
      if (tail === null) {
        continuityNotice = `尾帧接力：来源镜头 ${continuityId} 的片段抽尾帧失败（ffmpeg 缺失或解码失败）⇒ 回落定稿首帧（或模板默认首帧）。`;
      } else {
        relayFrameDataUrl = tail;
      }
    }
  }
  const firstFrameDataUrl =
    relayFrameDataUrl ??
    (input.useFirstFrame === true && shot.imageUrl !== undefined && shot.imageUrl !== ""
      ? await resolveMediaDataUrl(shot.imageUrl)
      : undefined);
  return { continuityNotice, firstFrameDataUrl };
}

/** 口型提示落镜头：显式关闭 / 上游回落 / 全对上 三档，口径同 ISSUE 6262 判据。 */
function applyComfyLipSyncNotice(
  shot: ShotRecord,
  input: SubmitVideoInput,
  hasAudio: boolean,
  lipSyncFallback: string | undefined,
): void {
  if (input.useLipSync === false && hasAudio) {
    shot.lipSyncNotice = "已手动关闭口型同步：本镜走图生视频，口型未由音频驱动。";
  } else if (lipSyncFallback === undefined) {
    delete shot.lipSyncNotice;
  } else {
    shot.lipSyncNotice = lipSyncFallback;
  }
}

async function submitComfyVideoBranch(
  id: string,
  state: WorkshopSessionState,
  shot: ShotRecord,
  input: SubmitVideoInput,
  frame: VideoFirstFrame,
) {
  /* 逐镜口型接线（ISSUE 6262）：有对白音轨时把音频真喂进口型通道；
   * `useLipSync === false` 是逐镜关掉它的显式开关。 */
  const hasAudio = shot.audioUrl !== undefined && shot.audioUrl !== "";
  const audioDataUrl =
    input.useLipSync === false || !hasAudio
      ? undefined
      : await resolveMediaDataUrl(String(shot.audioUrl));
  const r = await submitVideoViaComfyUI({
    prompt: appendPromptOnce(input.prompt ?? shot.description, state.meta.visualBible),
    negative: appendPromptOnce(input.negative ?? shot.negativePrompt, state.meta.negativeExtra),
    imageDataUrl: frame.firstFrameDataUrl,
    audioDataUrl,
    duration: input.duration,
    frames: input.frames,
    fps: input.fps,
    seed: input.seed,
    size: input.size,
    sessionId: id,
  });
  shot.videoVia = r.via;
  applyComfyLipSyncNotice(shot, input, hasAudio, r.lipSyncFallback);
  if (r.url !== undefined && r.url !== "") {
    shot.clipUrl = r.url;
    shot.clipStatus = "done";
  }
  return {
    url: r.url,
    channel: "comfyui",
    via: r.via,
    ...(r.lipSyncFallback === undefined ? {} : { lipSyncFallback: r.lipSyncFallback }),
    ...(r.paramsNote === undefined ? {} : { paramsNote: r.paramsNote }),
    ...(frame.continuityNotice === undefined ? {} : { continuityNotice: frame.continuityNotice }),
  };
}

async function submitApiVideoBranch(
  state: WorkshopSessionState,
  shot: ShotRecord,
  input: SubmitVideoInput,
  frame: VideoFirstFrame,
) {
  /* API 通道：画幅按**视频场景**尺寸表折成 "WxH"（与界面 / 成片同一张生效表），
   * 缺省不折 —— 上游默认继续生效。 */
  const apiSize =
    input.size === undefined
      ? undefined
      : sizeSpecToWxH(input.size, "video", await loadSizePresetTable());
  const result = await submitVideoViaApi({
    prompt: appendPromptOnce(input.prompt ?? shot.description, state.meta.visualBible),
    negative: appendPromptOnce(input.negative ?? shot.negativePrompt, state.meta.negativeExtra),
    imageDataUrl: frame.firstFrameDataUrl,
    frames: input.frames,
    fps: input.fps,
    duration: input.duration,
    seed: input.seed,
    size: apiSize,
  });
  /* API 通道不接口型工作流（ISSUE 6262）：有对白时如实标记「未同步」，
   * 不把图生视频的产物冒充成口型通道产物。 */
  shot.videoVia = "i2v";
  if (shot.audioUrl !== undefined && shot.audioUrl !== "") {
    shot.lipSyncNotice = "API 视频通道不接口型工作流：本镜走图生视频，口型未同步。";
  } else {
    delete shot.lipSyncNotice;
  }
  if (result.url !== undefined && result.url !== "") {
    shot.clipUrl = result.url;
    shot.clipStatus = "done";
  } else if (result.remoteTaskId !== undefined && result.remoteTaskId !== "") {
    shot.clipUrl = `task:${result.remoteTaskId}`;
    shot.clipStatus = "running";
  }
  return frame.continuityNotice === undefined
    ? result
    : { ...result, continuityNotice: frame.continuityNotice };
}

async function submitVideoImpl(id: string, input: SubmitVideoInput) {
  const { state, baseline } = await load(id);
  const shot = state.shots.find((s) => s.id === input.shotId);
  if (!shot) {
    throw new Error(`镜头不存在：${input.shotId}`);
  }
  /* 幂等闸（ISSUE 3852）：镜头已有产物（done 的 url）或在跑的异步任务
   * （`task:` 前缀）时，重试 / 二次指令不再重新提交外部计费调用，也不再用
   * 新任务句柄覆盖旧的（旧的将无法轮询取回）。显式 force 才重跑。
   * 会话锁（sessionMutationMutex）保证闸与外部计费提交之间没有并发插队
   *（ISSUE 3895）—— 锁内重读到的必是最新状态。 */
  if (input.force !== true && shot.clipUrl !== undefined && shot.clipUrl !== "") {
    return { url: shot.clipUrl, channel: input.channel ?? "api", skipped: true };
  }
  const frame = await resolveContinuityFrame(state, shot, input);
  const result =
    input.channel === "comfyui"
      ? await submitComfyVideoBranch(id, state, shot, input, frame)
      : await submitApiVideoBranch(state, shot, input, frame);
  await repo.updateState(id, state, baseline);
  return result;
}

export async function submitVideo(id: string, input: SubmitVideoInput) {
  return withLiveActivity(id, { kind: "render_video", label: "正在提交视频生成" }, () =>
    sessionMutationMutex.run(id, () => submitVideoImpl(id, input)),
  );
}

async function pollVideoImpl(id: string, shotId: string) {
  const { state, baseline } = await load(id);
  const shot = state.shots.find((s) => s.id === shotId);
  if (!shot) {
    throw new Error(`镜头不存在：${shotId}`);
  }
  const taskId = extractRemoteTaskId(shot.clipUrl);
  if (taskId === null || taskId === "") {
    return {
      pending: false,
      url: shot.clipUrl,
      note: "该镜头没有待轮询的异步任务",
    };
  }
  const r = await pollVideoViaApi(taskId);
  if (!r.pending && r.url !== undefined && r.url !== "") {
    shot.clipUrl = r.url;
    shot.clipStatus = "done";
    await repo.updateState(id, state, baseline);
  }
  return { pending: r.pending, url: r.url };
}

export async function pollVideo(id: string, shotId: string) {
  return withLiveActivity(id, { kind: "render_video", label: "正在查询视频结果" }, () =>
    sessionMutationMutex.run(id, () => pollVideoImpl(id, shotId)),
  );
}

// ── 阶段 6：成片合成 ─────────────────────────────────────────────

export type ComposeFinalInput = {
  render?: boolean;
  title?: string;
};

export type ComposeFinalResult = {
  outputPath?: string;
  plan: CompositionPlan;
  planPath: string;
  renderNote?: string;
};

/** 把分镜按序写出合成清单（JSON）。MP4 出片走应用内成片管线
 *  （`runWorkshopCompose` → `composeFilm`），本函数不再直接拼 ffmpeg。 */
export async function composeFinal(
  id: string,
  input: ComposeFinalInput = {},
): Promise<ComposeFinalResult> {
  return withLiveActivity(id, { kind: "render_film", label: "正在合成成片" }, () =>
    sessionMutationMutex.run(id, () => composeFinalImpl(id, input)),
  );
}

async function composeFinalImpl(
  id: string,
  input: ComposeFinalInput = {},
): Promise<ComposeFinalResult> {
  const { state, baseline } = await load(id);
  const plan = buildCompositionPlan(input.title ?? state.meta.title, state.shots);
  const planPath = await writeCompositionPlan(id, plan);
  const renderNote =
    input.render === true
      ? "此入口只写出合成清单；成片渲染由应用内成片管线（workshop_compose_final）执行"
      : undefined;
  state.stage = advancePipelineStage(state.stage, "final_edit");
  await repo.updateState(id, state, baseline);
  return { plan, planPath, renderNote };
}
