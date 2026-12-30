/**
 * 生视频提交的同步预检与成片启动辅助（从 `shot-media.server.ts` 拆出，控制单文件行数）。
 * 所有可同步判定的前置条件都在建片前返回可行动错误，避免「已提交」后后台才失败。
 */
import { workflowTemplateRepository } from "~/lib/core/repository";
import type { PromptDialectResolution } from "~/lib/workshop/prompt-dialect";
import type { Shot } from "~/lib/workshop/types";
import type { RenderShotVideoInput, RenderShotVideoResult } from "~/server/mcp/media-executor";
import { createFilmFromProject, startFilm } from "~/server/film/orchestrator";
import * as workshopRepo from "~/server/workshop/repository";

type ShotSessionState = NonNullable<Awaited<ReturnType<typeof workshopRepo.getSession>>>;

export type VideoWorkflowDefaults = {
  imageWorkflowId: string;
  videoWorkflowId: string;
};

/** 预检用：模板不存在 / 已停用视为不可用；仓储异常不在预检阶段误拒，交给入队报错。 */
async function workflowTemplateAvailable(userId: string, workflowId: string): Promise<boolean> {
  try {
    const row = await workflowTemplateRepository.findByIdForUser(userId, workflowId);
    return row !== null && row.enabled !== false;
  } catch {
    /* catch-ignore: 模板查询异常不阻断预检，由后续入队返回真实错误 */
    return true;
  }
}

/** 首帧图预检：显式 useFirstFrame 必须有定稿图；缺图时需有可用图类工作流或尾帧接力来源。 */
async function firstFramePreconditionError(args: {
  defaults: { imageWorkflowId: string };
  shot: Shot;
  state: ShotSessionState;
  useFirstFrame: boolean | undefined;
  userId: string;
}): Promise<string | null> {
  const firstFrame = typeof args.shot.imageUrl === "string" ? args.shot.imageUrl.trim() : "";
  if (firstFrame !== "") {
    return null;
  }
  if (args.useFirstFrame === true) {
    return (
      `提交视频失败：镜头 ${args.shot.id} 还没有首帧图（镜头图片未生成），无法按 useFirstFrame 用定稿图作首帧。` +
      "请先生成镜头图片，或去掉 useFirstFrame 后重试；本次未创建任务。"
    );
  }
  const relayId = args.shot.continuityFromShotId?.trim() ?? "";
  if (relayId !== "") {
    const source = args.state.shots.find((item) => item.id === relayId);
    if (source && typeof source.clipUrl === "string" && source.clipUrl.trim() !== "") {
      return null;
    }
  }
  if (args.defaults.imageWorkflowId === "") {
    return (
      `提交视频失败：镜头 ${args.shot.id} 缺少首帧图，且项目未配置图类工作流（imageWorkflowId）用于合成首帧。` +
      "请先生成镜头图片，或在项目设置中配置默认生图工作流后重试；本次未创建任务。"
    );
  }
  if (!(await workflowTemplateAvailable(args.userId, args.defaults.imageWorkflowId))) {
    return (
      `提交视频失败：图类工作流 ${args.defaults.imageWorkflowId} 不存在、已停用或无权使用，无法为镜头 ${args.shot.id} 合成首帧。` +
      "请先生成镜头图片，或到「工作流库」确认已导入并启用图类工作流后重试；本次未创建任务。"
    );
  }
  return null;
}

/** 视频工作流 + 首帧图的提交前校验；全部通过返回 null。 */
export async function videoSubmitPreconditionError(args: {
  defaults: VideoWorkflowDefaults;
  shot: Shot;
  state: ShotSessionState;
  useFirstFrame: boolean | undefined;
  userId: string;
}): Promise<string | null> {
  if (args.defaults.videoWorkflowId === "") {
    return (
      "提交视频失败：缺少视频类工作流（videoWorkflowId）。" +
      "请先在「工作流库」导入并启用视频工作流，再到项目设置的「默认工作流」里选择，或为项目配置默认生视频工作流后重试；本次未创建任务。"
    );
  }
  if (!(await workflowTemplateAvailable(args.userId, args.defaults.videoWorkflowId))) {
    return (
      `提交视频失败：视频类工作流 ${args.defaults.videoWorkflowId} 不存在、已停用或无权使用。` +
      "请到「工作流库」确认已导入并启用该工作流，再到项目设置的「默认工作流」里重新选择后重试；本次未创建任务。"
    );
  }
  return firstFramePreconditionError(args);
}

export function existingShotVideoResult(
  shot: Shot | undefined,
  force: boolean | undefined,
): RenderShotVideoResult | undefined {
  const clip = shot?.clipUrl ?? "";
  if (clip === "" || force === true) {
    return undefined;
  }
  if (clip.startsWith("film:")) {
    return {
      pollWith: "workshop_poll_video",
      status: "submitted",
      taskId: clip.slice("film:".length),
    };
  }
  return { status: "succeeded", videoUrl: clip };
}

export async function applyVideoShotOverrides(
  sessionId: string,
  state: ShotSessionState | null,
  shot: Shot | undefined,
  input: RenderShotVideoInput,
): Promise<void> {
  if (!state || !shot) {
    return;
  }
  if (input.prompt === undefined && input.negative === undefined) {
    return;
  }
  const baseline = structuredClone(state);
  if (input.prompt !== undefined) {
    shot.prompt = input.prompt;
  }
  if (input.negative !== undefined) {
    shot.negativePrompt = input.negative;
  }
  await workshopRepo.updateState(sessionId, state, baseline);
}

export async function startShotFilm(
  input: RenderShotVideoInput,
  owner: { projectId: string; userId: string },
  state: ShotSessionState | null,
  defaults: VideoWorkflowDefaults,
  promptDialect?: PromptDialectResolution["dialect"],
): Promise<{ filmId: string; started: boolean; warnings?: Array<string> }> {
  const meta = state?.meta;
  const created = await createFilmFromProject({
    userId: owner.userId,
    projectId: owner.projectId,
    shotIds: [input.shotId],
    ...(input.frames === undefined ? {} : { framesPerShot: input.frames }),
    ...(defaults.imageWorkflowId === "" ? {} : { imageWorkflowId: defaults.imageWorkflowId }),
    ...(defaults.videoWorkflowId === "" ? {} : { videoWorkflowId: defaults.videoWorkflowId }),
    ...(meta?.visualBible ? { visualBible: meta.visualBible } : {}),
    ...(meta?.negativeExtra ? { negativeExtra: meta.negativeExtra } : {}),
    ...(promptDialect === undefined ? {} : { promptDialect }),
  });
  const started = await startFilm(created.id, { skipCompose: true });
  const result: { filmId: string; started: boolean; warnings?: Array<string> } = {
    filmId: created.id,
    started: started !== undefined,
  };
  if (started?.warnings !== undefined) {
    result.warnings = started.warnings;
  }
  return result;
}
