/**
 * 工坊镜头媒体的唯一服务端执行层：生图走工作流库入队 + 应用任务系统，
 * 生视频走应用成片管线，状态查询 / 取消也读同一张任务表与影片表。
 *
 * MCP 应用内执行器、MCP 纯 Node 编排器的薄封装、界面与自主 run 只调用这里
 * （或与这里共享纯函数 `~/lib/workshop/shot-media-plan`），不再各自直连 ComfyUI
 * 或自建轮询。
 */
/* sequential-await: 任务轮询与回写必须等上一轮终态读数 */
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { taskRepository } from "~/lib/core/repository-task";
import { rootErrorMessage } from "~/lib/error-message";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { isTerminalTaskStatus } from "~/lib/task-state";
import { normalizeProjectWorkflowDefaults } from "~/lib/production/workflow-defaults";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import { planCharacterImage, planShotImage } from "~/lib/workshop/shot-media-plan";
import { resolvePromptDialect, type PromptDialectResolution } from "~/lib/workshop/prompt-dialect";
import type { SizeSpec } from "~/lib/media/size-presets";
import type { Shot } from "~/lib/workshop/types";
import { createFilmFromProject, startFilm } from "~/server/film/orchestrator";
import { readProductionRunRow } from "~/server/workshop/production-bridge";
import * as workshopRepo from "~/server/workshop/repository";
import { writeBackImageToSession } from "~/server/api/workshop-media-executor-review";
import { patchShotClipState } from "./shot-media-status.server";
import {
  dialectReportOf,
  workflowDialectInput,
  type WorkflowDialectInput,
} from "./workflow-dialect.server";
import type {
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  SubmitTaskResult,
} from "~/server/mcp/media-executor";

export { cancelMediaTask, getShotVideoStatus } from "./shot-media-status.server";

export type MediaOwner = { projectId: string; userId: string };

/** 入队未生效参数并入回包；没有 warnings 时保持原对象形状不变。 */
function withWarnings<T extends object>(
  value: T,
  warnings: ReadonlyArray<string> | undefined,
): T & { warnings?: Array<string> } {
  if (warnings === undefined || warnings.length === 0) {
    return value;
  }
  return { ...value, warnings: [...warnings] };
}

type SessionState = NonNullable<Awaited<ReturnType<typeof workshopRepo.getSession>>>;

export async function resolveMediaOwner(sessionId: string): Promise<MediaOwner> {
  const state = await workshopRepo.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const projectId = state.projectId ?? null;
  if (!projectId) {
    throw new Error("工坊会话未绑定应用项目（projectId 为空），无法把生成任务提交到应用任务系统");
  }
  const prod = await productionRepository.getByProjectId(projectId);
  if (!prod) {
    throw new Error(`工坊会话绑定的项目不存在：${projectId}`);
  }
  return { projectId, userId: prod.userId };
}

/** 工作流缺省：显式入参 → run 现值 → 项目默认（与 run.start 同一回落顺序）。 */
async function resolveWorkflowDefaults(projectId: string): Promise<{
  imageWorkflowId: string;
  videoWorkflowId: string;
}> {
  const row = await readProductionRunRow(projectId);
  const run = normalizeProductionRun(row?.run);
  const defaults = normalizeProjectWorkflowDefaults(row?.workflowDefaults);
  return {
    imageWorkflowId: run.imageWorkflowId || defaults.imageWorkflowId,
    videoWorkflowId: run.videoWorkflowId || defaults.videoWorkflowId,
  };
}

export async function resolveImageWorkflowId(
  projectId: string,
  explicit?: string,
): Promise<string> {
  const trimmed = explicit?.trim() ?? "";
  if (trimmed !== "") {
    return trimmed;
  }
  const defaults = await resolveWorkflowDefaults(projectId);
  if (defaults.imageWorkflowId !== "") {
    return defaults.imageWorkflowId;
  }
  throw new Error("缺少图类工作流：请在调用时传 workflowId，或在项目中设置默认生图工作流");
}

function findImageTarget(
  state: SessionState,
  input: Pick<RenderShotImageInput, "characterId" | "shotId">,
): { character: SessionState["characters"][number] | undefined; shot: Shot | undefined } {
  return {
    character: input.characterId
      ? state.characters.find((item) => item.id === input.characterId)
      : undefined,
    shot: input.shotId ? state.shots.find((item) => item.id === input.shotId) : undefined,
  };
}

type ImagePlan = {
  identityReferenceCount: number;
  loras: ReturnType<typeof planShotImage>["loras"];
  negative?: string;
  prompt: string;
  promptDialect: PromptDialectResolution;
  referenceImages: Array<string>;
  seed: number;
  size?: SizeSpec;
  warnings: Array<string>;
};

function imagePlanFor(args: {
  character: SessionState["characters"][number] | undefined;
  dialectInput: WorkflowDialectInput;
  input: RenderShotImageInput;
  shot: Shot | undefined;
  state: SessionState;
}): ImagePlan {
  const { state, input, shot, character, dialectInput } = args;
  const meta = state.meta;
  const declared = input.promptDialect ?? dialectInput.declared ?? undefined;
  const scenes = Array.isArray(state.scenes) ? state.scenes : [];
  const scene = shot ? scenes.find((item) => item.id === shot.sceneId) : undefined;
  if (shot) {
    return planShotImage(shot, state.characters, meta, {
      dialectContext: dialectInput.ctx,
      negative: input.negative,
      prompt: input.prompt,
      promptDialect: declared,
      referenceImages: input.referenceImages,
      referenceRoles: input.referenceRoles,
      seed: input.seed,
      size: input.size,
      scene,
    });
  }
  if (!character) {
    throw new Error("工坊生图需要有效的 shotId 或 characterId");
  }
  const plan = planCharacterImage(character, meta, {
    dialectContext: dialectInput.ctx,
    negative: input.negative,
    prompt: input.prompt,
    promptDialect: declared,
    seed: input.seed,
    size: input.size,
  });
  return { ...plan, identityReferenceCount: 0, referenceImages: [], loras: [] };
}

/** 提交即回：建工作流任务行后后台等终态并回写镜头 / 角色产物。 */
export async function submitShotImage(input: RenderShotImageInput): Promise<SubmitTaskResult> {
  try {
    const [{ projectId, userId }, state] = await Promise.all([
      resolveMediaOwner(input.sessionId),
      workshopRepo.getSession(input.sessionId),
    ]);
    if (!state) {
      return { status: "failed", error: `工坊会话不存在：${input.sessionId}` };
    }
    const { shot, character } = findImageTarget(state, input);
    if (!shot && !character) {
      return { status: "failed", error: "工坊生图需要有效的 shotId 或 characterId" };
    }
    const workflowId = await resolveImageWorkflowId(projectId, input.workflowId);
    const dialectInput = await workflowDialectInput(userId, workflowId);
    const plan = imagePlanFor({ state, input, shot, character, dialectInput });
    const { taskId, warnings } = await createWorkflowRunTask({
      userId,
      workflowId,
      projectId,
      values: {
        prompt: plan.prompt,
        ...(plan.negative === undefined ? {} : { negativePrompt: plan.negative }),
        ...(plan.size === undefined ? {} : { size: plan.size }),
        seed: plan.seed,
        ...(plan.loras.length === 0 ? {} : { loras: plan.loras }),
        ...(plan.referenceImages.length === 0
          ? {}
          : {
              referenceImages: plan.referenceImages,
              ...(plan.identityReferenceCount > 0
                ? { identityReferenceCount: plan.identityReferenceCount }
                : {}),
            }),
      },
    });
    const allWarnings = [...plan.warnings, ...(warnings ?? [])];
    waitImageTaskAndWriteBack(taskId, input, plan.prompt, plan.seed);
    return withWarnings(
      { status: "submitted", taskId, seed: plan.seed, ...dialectReportOf(plan.promptDialect) },
      allWarnings,
    );
  } catch (error) {
    return { status: "failed", error: `提交生图任务：${rootErrorMessage(error, "未知错误")}` };
  }
}

/** 阻塞版：入队后经任务系统等出图，再把产物与种子写回会话。 */
export async function renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
  const [{ projectId, userId }, state] = await Promise.all([
    resolveMediaOwner(input.sessionId),
    workshopRepo.getSession(input.sessionId),
  ]);
  if (!state) {
    return { status: "failed", error: `工坊会话不存在：${input.sessionId}` };
  }
  const { shot, character } = findImageTarget(state, input);
  if (!shot && !character) {
    throw new Error("工坊生图需要有效的 shotId 或 characterId");
  }
  const workflowId = await resolveImageWorkflowId(projectId, input.workflowId);
  const dialectInput = await workflowDialectInput(userId, workflowId);
  const plan = imagePlanFor({ state, input, shot, character, dialectInput });
  const result = await synthesizeFirstFrame({
    userId,
    workflowId,
    prompt: plan.prompt,
    ...(plan.negative === undefined ? {} : { negative: plan.negative }),
    projectId,
    ...(plan.referenceImages.length === 0
      ? {}
      : {
          referenceImages: plan.referenceImages,
          ...(plan.identityReferenceCount > 0
            ? { identityReferenceCount: plan.identityReferenceCount }
            : {}),
        }),
    ...(plan.loras.length === 0 ? {} : { loras: plan.loras }),
    seed: plan.seed,
    ...(plan.size === undefined ? {} : { size: plan.size }),
  });
  await writeBackImageToSession(
    input.sessionId,
    { ...(shot ? { shotId: shot.id } : {}), ...(character ? { characterId: character.id } : {}) },
    result.imageUrl,
    plan.prompt,
    plan.seed,
  );
  const allWarnings = [...plan.warnings, ...(result.warnings ?? [])];
  return withWarnings(
    {
      status: "succeeded",
      imageUrl: result.imageUrl,
      taskId: result.taskId,
      seed: plan.seed,
      ...dialectReportOf(plan.promptDialect),
    },
    allWarnings,
  );
}

/** 提交后的后台等待：成功回写镜头 / 角色产物，失败只记日志（提交方经任务表看原因）。 */
export function waitImageTaskAndWriteBack(
  taskId: string,
  input: Pick<RenderShotImageInput, "sessionId" | "shotId" | "characterId">,
  prompt: string,
  seed?: number,
): void {
  void (async () => {
    const deadline = Date.now() + 30 * 60_000;
    for (;;) {
      const row = await taskRepository.findExecutionProgress(taskId);
      if (!row) {
        throw new Error("任务已不存在（可能被删除）");
      }
      if (isTerminalTaskStatus(row.status)) {
        if (row.status !== "SUCCEEDED") {
          throw new Error(row.error ?? `生图任务失败（${row.status}）`);
        }
        const images = isUnknownArray(row.resultImages) ? row.resultImages : [];
        const first = asRecord(images.find((im) => asRecord(im)?.mediaType === "image"));
        const url = typeof first?.localPath === "string" ? first.localPath : undefined;
        if (url === undefined || url === "") {
          throw new Error("生图任务无图像输出");
        }
        await writeBackImageToSession(
          input.sessionId,
          {
            ...(input.shotId ? { shotId: input.shotId } : {}),
            ...(input.characterId ? { characterId: input.characterId } : {}),
          },
          url,
          prompt,
          seed,
        );
        return;
      }
      if (Date.now() > deadline) {
        throw new Error("生图任务后台等待超过 30 分钟上限（任务仍在跑，未被取消）");
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  })().catch((error: unknown) => {
    logger.warn(
      `[mcp-media] 生图任务 ${taskId} 后续处理失败：等待出图：${rootErrorMessage(error, "未知错误")}`,
    );
  });
}

function existingShotVideoResult(
  shot: Shot | undefined,
  force: boolean | undefined,
): RenderShotVideoResult | undefined {
  const clip = shot?.clipUrl ?? "";
  if (clip === "" || force === true) {
    return undefined;
  }
  if (clip.startsWith("film:")) {
    return { status: "submitted", taskId: clip.slice("film:".length) };
  }
  return { status: "succeeded", videoUrl: clip };
}

async function applyVideoShotOverrides(
  sessionId: string,
  state: SessionState | null,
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

async function startShotFilm(
  input: RenderShotVideoInput,
  owner: MediaOwner,
  state: SessionState | null,
  promptDialect?: PromptDialectResolution["dialect"],
): Promise<{ filmId: string; warnings?: Array<string> }> {
  const defaults = await resolveWorkflowDefaults(owner.projectId);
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
  const result: { filmId: string; warnings?: Array<string> } = { filmId: created.id };
  if (started?.warnings !== undefined) {
    result.warnings = started.warnings;
  }
  return result;
}

function videoParamsNote(input: RenderShotVideoInput): Record<string, string> | undefined {
  const e = (
    [
      [
        "channel",
        input.channel !== undefined,
        "成片管线执行器忽略 channel（由应用成片管线决定通道）",
      ],
      [
        "duration",
        input.duration !== undefined,
        "成片管线执行器未按逐镜 duration 覆写（时长由成片阶段统一）",
      ],
      ["seed", input.seed !== undefined, "成片管线执行器未透传 seed 到视频生成"],
      ["size", input.size !== undefined, "成片管线执行器未透传逐镜画幅（画幅由成片阶段统一）"],
      [
        "continuityFromShotId",
        input.continuityFromShotId !== undefined && input.continuityFromShotId !== "",
        "成片管线执行器未执行尾帧接力（continuityFromShotId 未生效）",
      ],
      [
        "useLipSync",
        input.useLipSync !== undefined,
        "成片管线执行器未按逐镜 useLipSync 覆写（沿用会话/镜头配置）",
      ],
    ] as const
  )
    .filter(([, on]) => on)
    .map(([k, , msg]) => [k, msg] as const);
  return e.length > 0 ? Object.fromEntries(e) : undefined;
}

/** 生视频走应用成片管线（建片 → 逐镜入队），镜头先记 `film:<id>` 供后续查询 / 取消。 */
export async function submitShotVideo(
  input: RenderShotVideoInput,
  owner?: MediaOwner,
): Promise<RenderShotVideoResult> {
  const resolvedOwner = owner ?? (await resolveMediaOwner(input.sessionId));
  const defaults = await resolveWorkflowDefaults(resolvedOwner.projectId);
  const videoWorkflow = defaults.videoWorkflowId
    ? await workflowDialectInput(resolvedOwner.userId, defaults.videoWorkflowId)
    : { ctx: { taskType: "I2V" }, declared: null };
  const dialectResolution = resolvePromptDialect(
    input.promptDialect ?? videoWorkflow.declared ?? undefined,
    videoWorkflow.ctx,
  );
  const state = await workshopRepo.getSession(input.sessionId);
  const shot = state?.shots.find((item) => item.id === input.shotId);
  if (state && !shot) throw new Error(`镜头不存在：${input.shotId}`);
  const existing = existingShotVideoResult(shot, input.force);
  if (existing !== undefined) return { ...existing, ...dialectReportOf(dialectResolution) };
  await applyVideoShotOverrides(input.sessionId, state, shot, input);
  const { filmId, warnings } = await startShotFilm(
    input,
    resolvedOwner,
    state,
    dialectResolution.dialect,
  );
  await patchShotClipState(input.sessionId, input.shotId, {
    clipStatus: "running",
    clipUrl: `film:${filmId}`,
  });
  const paramsNote = videoParamsNote(input);
  return withWarnings(
    {
      status: "submitted",
      taskId: filmId,
      ...(paramsNote ? { paramsNote } : {}),
      ...dialectReportOf(dialectResolution),
    },
    warnings,
  );
}
