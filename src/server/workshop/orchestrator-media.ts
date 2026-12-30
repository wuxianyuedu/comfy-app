/**
 * 工坊服务端编排的媒体阶段（MCP / CLI 可达面的薄封装）。
 *
 * 这里不再自己拼工作流、直投 ComfyUI 或轮询外部通道：生图交给应用任务系统
 *（`workflow-run.server` 入队），生视频交给应用成片管线，查询与取消读同一张
 * 任务表 / 影片表。真正实现收在 `shot-media.server.ts`。
 *
 * 本文件被纯 Node MCP 入口静态导入，因此只能**动态**加载 `server-only` 服务；
 * 在纯 Node 下真正调用媒体阶段需要入口注入媒体执行器（stdio 经 HTTP 调应用）。
 */
import type { SizeSpec } from "~/lib/media/size-presets";
import type { PromptDialect, PromptDialectSource } from "~/lib/workshop/prompt-dialect";
import { NO_COMPOSE_SHOTS_ERROR } from "~/lib/workshop/compose-readiness";
import { advancePipelineStage } from "~/lib/workshop/types";
import { buildCompositionPlan, type CompositionPlan, writeCompositionPlan } from "./final-compose";
import { withLiveActivity } from "./orchestrator-activity";
import { sessionMutationMutex } from "./orchestrator-core";
import { getSession, updateState } from "./repository";

export type GenerateImageInput = {
  /** @deprecated 媒体链路已统一到应用任务系统，保留字段仅为兼容旧调用。 */
  channel?: "api" | "comfyui" | undefined;
  characterId?: string | undefined;
  force?: boolean | undefined;
  negative?: string | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  referenceImages?: Array<string> | undefined;
  referenceRoles?: Array<string> | undefined;
  seed?: number | undefined;
  shotId?: string | undefined;
  size?: SizeSpec | undefined;
  workflowId?: string | undefined;
};

export type GenerateImageResult = {
  channel?: string;
  prompt?: string;
  promptDialect?: PromptDialect;
  promptDialectReason?: string;
  promptDialectSource?: PromptDialectSource;
  seed?: number;
  taskId?: string;
  url: string;
  warnings?: Array<string>;
};

export type SubmitVideoInput = {
  /** @deprecated 媒体链路已统一到应用成片管线，保留字段仅为兼容旧调用。 */
  channel?: "api" | "comfyui" | undefined;
  continuityFromShotId?: string | undefined;
  duration?: number | undefined;
  force?: boolean | undefined;
  fps?: number | undefined;
  frames?: number | undefined;
  negative?: string | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  seed?: number | undefined;
  shotId: string;
  size?: SizeSpec | undefined;
  useFirstFrame?: boolean | undefined;
  useLipSync?: boolean | undefined;
};

export type SubmitVideoResult = {
  channel?: string;
  paramsNote?: Record<string, string>;
  pollWith?: "workshop_poll_video";
  promptDialect?: PromptDialect;
  promptDialectReason?: string;
  promptDialectSource?: PromptDialectSource;
  status: "failed" | "submitted" | "succeeded";
  taskId?: string;
  videoUrl?: string;
  warnings?: Array<string>;
};

export type PollVideoResult = {
  error?: string;
  pending: boolean;
  progress?: number;
  status?: string;
  taskId?: string;
  url?: string;
};

function buildRenderShotImageInput(id: string, input: GenerateImageInput) {
  return {
    sessionId: id,
    ...(input.shotId === undefined ? {} : { shotId: input.shotId }),
    ...(input.characterId === undefined ? {} : { characterId: input.characterId }),
    ...(input.force === undefined ? {} : { force: input.force }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    ...(input.promptDialect === undefined ? {} : { promptDialect: input.promptDialect }),
    ...(input.negative === undefined ? {} : { negative: input.negative }),
    ...(input.seed === undefined ? {} : { seed: input.seed }),
    ...(input.size === undefined ? {} : { size: input.size }),
    ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
    ...(input.referenceImages === undefined ? {} : { referenceImages: input.referenceImages }),
    ...(input.referenceRoles === undefined ? {} : { referenceRoles: input.referenceRoles }),
  };
}

function toGenerateImageResult(
  input: GenerateImageInput,
  result: {
    imageUrl?: string;
    promptDialect?: PromptDialect;
    promptDialectReason?: string;
    promptDialectSource?: PromptDialectSource;
    seed?: number;
    status: string;
    taskId?: string;
    warnings?: Array<string>;
  },
): GenerateImageResult {
  if (result.status === "failed" || result.imageUrl === undefined || result.imageUrl === "") {
    throw new Error("生图失败：应用任务系统未返回图片地址");
  }
  return {
    url: result.imageUrl,
    ...(result.taskId === undefined ? {} : { taskId: result.taskId }),
    ...(result.seed === undefined ? {} : { seed: result.seed }),
    ...(result.warnings === undefined ? {} : { warnings: result.warnings }),
    ...(result.promptDialect === undefined ? {} : { promptDialect: result.promptDialect }),
    ...(result.promptDialectReason === undefined
      ? {}
      : { promptDialectReason: result.promptDialectReason }),
    ...(result.promptDialectSource === undefined
      ? {}
      : { promptDialectSource: result.promptDialectSource }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
  };
}

/** 生图阶段：应用任务系统阻塞到出图，再把产物与种子写回会话（与界面 / run 同口径）。 */
export async function generateImage(
  id: string,
  input: GenerateImageInput,
): Promise<GenerateImageResult> {
  return withLiveActivity(id, { kind: "render_images", label: "正在提交生图任务" }, () =>
    sessionMutationMutex.run(id, async () => {
      if (!input.shotId && !input.characterId) {
        throw new Error("生图需要 shotId 或 characterId");
      }
      const media = await import("~/server/workshop-media/shot-media.server");
      const result = await media.renderShotImage(buildRenderShotImageInput(id, input));
      return toGenerateImageResult(input, result);
    }),
  );
}

/** 生视频阶段：走应用成片管线（建片 → 入队），镜头记 `film:<id>` 供查询 / 取消。 */
// oxfmt-ignore
function buildSubmitVideoInput(id: string, input: SubmitVideoInput) {
  return {
    sessionId: id,
    shotId: input.shotId,
    ...(input.channel === undefined ? {} : { channel: input.channel }),
    ...(input.continuityFromShotId === undefined ? {} : { continuityFromShotId: input.continuityFromShotId }),
    ...(input.duration === undefined ? {} : { duration: input.duration }),
    ...(input.force === undefined ? {} : { force: input.force }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    ...(input.promptDialect === undefined ? {} : { promptDialect: input.promptDialect }),
    ...(input.negative === undefined ? {} : { negative: input.negative }),
    ...(input.fps === undefined ? {} : { fps: input.fps }),
    ...(input.frames === undefined ? {} : { frames: input.frames }),
    ...(input.seed === undefined ? {} : { seed: input.seed }),
    ...(input.size === undefined ? {} : { size: input.size }),
    ...(input.useFirstFrame === undefined ? {} : { useFirstFrame: input.useFirstFrame }),
    ...(input.useLipSync === undefined ? {} : { useLipSync: input.useLipSync }),
  };
}

export async function submitVideo(id: string, input: SubmitVideoInput): Promise<SubmitVideoResult> {
  return withLiveActivity(id, { kind: "render_video", label: "正在提交视频生成" }, () =>
    sessionMutationMutex.run(id, async () => {
      const media = await import("~/server/workshop-media/shot-media.server");
      const result = await media.submitShotVideo(buildSubmitVideoInput(id, input));
      if (result.status === "failed") {
        throw new Error(result.error ?? "视频提交失败：成片管线未返回任务");
      }
      return result;
    }),
  );
}

/** 轮询视频阶段：读成片管线 / 任务表并回写 clipUrl。 */
export async function pollVideo(id: string, shotId: string): Promise<PollVideoResult> {
  return withLiveActivity(id, { kind: "render_video", label: "正在查询视频结果" }, () =>
    sessionMutationMutex.run(id, async () => {
      const media = await import("~/server/workshop-media/shot-media.server");
      const status = await media.getShotVideoStatus({ sessionId: id, shotId });
      return {
        pending:
          status.pending === true || status.status === "pending" || status.status === "running",
        status: status.status,
        ...(status.taskId === "" ? {} : { taskId: status.taskId }),
        ...(status.url === undefined ? {} : { url: status.url }),
        ...(status.videoUrl === undefined ? {} : { url: status.videoUrl }),
        ...(status.progress === undefined ? {} : { progress: status.progress }),
        ...(status.error === undefined ? {} : { error: status.error }),
      };
    }),
  );
}

// ── 阶段 6：成片合成 ─────────────────────────────────────────────

export type ComposeFinalInput = {
  render?: boolean | undefined;
  title?: string | undefined;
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
  const state = await getSession(id);
  if (!state) {
    throw new Error(`工坊会话不存在：${id}`);
  }
  /* 零镜头会话没有可合成的分镜：直接拒绝，不写空清单、不把 stage 推到 final_edit。 */
  if (state.shots.length === 0) {
    throw new Error(NO_COMPOSE_SHOTS_ERROR);
  }
  const baseline = structuredClone(state);
  const plan = buildCompositionPlan(input.title ?? state.meta.title, state.shots);
  const planPath = await writeCompositionPlan(id, plan);
  const renderNote =
    input.render === true
      ? "此入口只写出合成清单；成片渲染由应用内成片管线（workshop_compose_final）执行"
      : undefined;
  /* 有分镜才进 final_edit（内容推导）；零镜头已在上面拒绝。 */
  state.stage = advancePipelineStage(state.stage, "final_edit");
  await updateState(id, state, baseline);
  return {
    plan,
    planPath,
    ...(renderNote === undefined ? {} : { renderNote }),
  };
}
