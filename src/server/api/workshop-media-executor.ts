/**
 * 应用内工坊媒体执行器：在 Next 进程内直接调用服务端函数。
 *
 * 供 /api/mcp 路由注入；不在 MCP 纯 Node 入口里使用（那条路走 HTTP 客户端）。
 * 这里可以依赖 server-only 模块，因为只在 Next 服务端进程运行。
 */
/* sequential-await: 生图任务轮询必须逐轮等终态读数，回写依赖轮内结果（无法并行） */
import "server-only";

import { randomSeed } from "~/lib/comfyui/random-seed";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { shotSizeFor } from "~/lib/film/film-size";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { taskRepository } from "~/lib/core/repository-task";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { productionRepository } from "~/lib/core/repository-production";
import { buildCharacterNegative, buildCharacterPrompt } from "~/lib/workshop/prompt-builder";
import {
  normalizeReferenceRoles,
  orderedReferences,
  referenceRoleAnnotation,
} from "~/lib/workshop/reference-roles";
import { performanceRefsOf, threeViewRefsOf } from "~/lib/workshop/acting-reference";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import { isTerminalTaskStatus } from "~/lib/task-state";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { createFilmFromProject, startFilm } from "~/server/film/orchestrator";
import { startRun as startWorkshopRun } from "~/server/workshop/orchestrator";
import {
  autoselectShotImage,
  regenerateShot,
  reviewContent,
  reviewScript,
  reviewShotImage,
  reviseScript,
} from "~/server/agent/review";
import { withLiveActivity, publishLiveActivity } from "~/server/workshop/orchestrator-activity";
import * as workshopRepo from "~/server/workshop/repository";

import type { Character, Shot } from "~/lib/workshop/types";
import type {
  AutoselectShotInput,
  ComposeInput,
  ComposeResult,
  MediaTaskStatus,
  RegenerateShotInput,
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  ReviewCharacterInput,
  ReviewScriptInput,
  ReviewShotInput,
  ReviseScriptInput,
  SubmitTaskResult,
  WorkshopMediaExecutor,
} from "~/server/mcp/media-executor";
import {
  composeRecordOf,
  executeWorkshopCompose,
  type ComposeTaskRecord,
} from "~/server/api/workshop-compose-runner";

function pickPrompt(shot: { description: string; negativePrompt?: string; prompt?: string }): {
  negative?: string;
  prompt: string;
} {
  return {
    prompt: shot.prompt !== undefined && shot.prompt !== "" ? shot.prompt : shot.description,
    negative:
      shot.negativePrompt !== undefined && shot.negativePrompt !== ""
        ? shot.negativePrompt
        : undefined,
  };
}

async function resolveOwner(sessionId: string): Promise<{ projectId: string; userId: string }> {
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

function resolveImageWorkflowId(explicit?: string): string {
  if (explicit !== undefined && explicit !== "") {
    return explicit;
  }
  throw new Error("缺少图类工作流：请在调用时传 workflowId");
}

function resolveImagePrompt(
  input: RenderShotImageInput,
  state: NonNullable<Awaited<ReturnType<typeof workshopRepo.getSession>>>,
  shot: Shot | undefined,
  character: Character | undefined,
): { negative?: string; prompt: string; referenceImages: Array<string> } {
  if (shot) {
    const p = pickPrompt(shot);
    const shotImages = input.referenceImages ?? shot.referenceImages ?? [];
    const roles = normalizeReferenceRoles(
      input.referenceRoles ?? shot.referenceRoles,
      shotImages.length,
    );
    const refs = orderedReferences({
      performance: performanceRefsOf(state.characters, shot.characterIds),
      shotImages,
      shotRoles: roles,
      threeViews: threeViewRefsOf(state.characters, shot.characterIds),
    });
    const annotation = referenceRoleAnnotation(
      refs.map((r) => r.role),
      true,
    );
    const base = input.prompt ?? p.prompt;
    return {
      prompt: annotation === "" ? base : `${base}, ${annotation}`,
      negative: input.negative ?? p.negative,
      referenceImages: refs.map((r) => r.url),
    };
  }
  if (!character) {
    throw new Error("renderShotImage 需要有效的 shotId 或 characterId");
  }
  return {
    prompt: input.prompt ?? buildCharacterPrompt(character),
    negative: input.negative ?? (buildCharacterNegative(character) || undefined),
    referenceImages: [],
  };
}

async function writeBackImage(
  sessionId: string,
  shotId: string | undefined,
  characterId: string | undefined,
  imageUrl: string,
  prompt: string,
): Promise<void> {
  const fresh = await workshopRepo.getSession(sessionId);
  if (!fresh) {
    return;
  }
  if (shotId) {
    const target = fresh.shots.find((s) => s.id === shotId);
    if (target) {
      target.imageUrl = imageUrl;
      target.status = "done";
    }
  } else if (characterId) {
    const target = fresh.characters.find((c) => c.id === characterId);
    if (target) {
      target.positivePrompt = prompt;
    }
  }
  await workshopRepo.updateState(sessionId, fresh);
}

// ── 提交即回（ISSUE 7032）：生图 / 成片合成的后台两段 ─────────────────────
// MCP 客户端默认 60s 就超时；长任务不许在一次工具调用里同步等结果。提交那一跳
// 只建任务行 / 挂后台，产物与进度经 `getTaskStatus` 查询（MCP 面 = poll_task）。

/** 成片合成任务的进程内账本（`compose:<sessionId>` ⇒ 状态）：合成不是工作流库
 *  任务行（无 task 表行），taskRepository 查不到 ⇒ 单独记。键含会话号，同会话
 *  重复提交以最后一次为准（合成幂等覆盖成片产物）。 */
const composeTasks = new Map<string, ComposeTaskRecord>();

/** 生图任务提交后的后台等待 + 会话态回写（**不 await**）：任务行自己的超时
 *  （`resolveTaskTimeoutMs`，派发侧执行）保证行终会到终态；这里按固定上限轮询
 *  是兜底，防止行被删 / 超时口径漂移时留下永不结束的活性条目。成功回写镜头 /
 *  角色产物（与阻塞版 `renderShotImage` 的 writeBackImage 同一落点）；失败只记
 *  日志不打断 —— MCP 客户端那侧经 poll 拿到的是任务行自己的失败原因。 */
function waitImageTaskAndWriteBack(
  taskId: string,
  input: RenderShotImageInput,
  prompt: string,
): void {
  void withLiveActivity(
    input.sessionId,
    { kind: "render_images", label: "MCP 生图任务进行中" },
    async () => {
      /* 上限取 30 分钟：比任何工作流默认超时都宽，只兜「行被删」之外的漂移。 */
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
          await writeBackImage(input.sessionId, input.shotId, input.characterId, url, prompt);
          return;
        }
        if (Date.now() > deadline) {
          throw new Error("生图任务后台等待超过 30 分钟上限（任务仍在跑，未被取消）");
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    },
  ).catch((error: unknown) => {
    logger.warn(`[mcp-media] 生图任务 ${taskId} 后续处理失败：${errorText(error, "等待出图")}`);
  });
}

async function submitComposeTask(input: ComposeInput): Promise<SubmitTaskResult> {
  const taskId = `compose:${input.sessionId}`;
  let owner: { projectId: string; userId: string } | undefined;
  if (input.render === true) {
    try {
      owner = await resolveOwner(input.sessionId);
    } catch (error) {
      return { error: errorText(error, "提交成片合成"), status: "failed" };
    }
  }
  composeTasks.set(taskId, { status: "running" });
  /* 先落「已提交」活性再返回（ISSUE 7032）：submit 的回包语义是「任务在场」，
   * 界面 / run status 必须先于回包看到这条活性；后台段结束时清掉。 */
  await publishLiveActivity(input.sessionId, {
    kind: "compose_final",
    label: "MCP 成片合成中",
  });
  void (async () => {
    try {
      const result = await executeWorkshopCompose(input.sessionId, owner, input);
      composeTasks.set(taskId, composeRecordOf(result));
    } catch (error) {
      logger.warn(`[mcp-media] 成片合成任务 ${taskId} 失败：${errorText(error, "成片合成")}`);
      composeTasks.set(taskId, { error: errorText(error, "成片合成"), status: "failed" });
    } finally {
      await publishLiveActivity(input.sessionId, null).catch(() => undefined);
    }
  })();
  return { status: "submitted", taskId };
}

async function composeBlocking(input: ComposeInput): Promise<ComposeResult> {
  try {
    const owner = input.render === true ? await resolveOwner(input.sessionId) : undefined;
    const result = await executeWorkshopCompose(input.sessionId, owner, input);
    return {
      ...(result.error === undefined ? {} : { error: result.error }),
      ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
      ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
      ...(result.outputPath === undefined ? {} : { outputPath: result.outputPath }),
      planPath: result.planPath,
      ...(result.renderNote === undefined ? {} : { renderNote: result.renderNote }),
      status: result.status,
    };
  } catch (error) {
    return { error: errorText(error, "成片合成"), status: "failed" };
  }
}

export function createAppMediaExecutor(): WorkshopMediaExecutor {
  return {
    async renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
      const { projectId, userId } = await resolveOwner(input.sessionId);
      const state = await workshopRepo.getSession(input.sessionId);
      if (!state) {
        return { status: "failed" };
      }
      const workflowId = resolveImageWorkflowId(input.workflowId);
      const shot = input.shotId ? state.shots.find((s) => s.id === input.shotId) : undefined;
      const character = input.characterId
        ? state.characters.find((c) => c.id === input.characterId)
        : undefined;
      if (!shot && !character) {
        throw new Error("renderShotImage 需要有效的 shotId 或 characterId");
      }
      const resolved = resolveImagePrompt(input, state, shot, character);
      const seed = input.seed ?? randomSeed();
      const result = await synthesizeFirstFrame({
        userId,
        workflowId,
        prompt: resolved.prompt,
        negative: resolved.negative,
        projectId,
        referenceImages: resolved.referenceImages.length > 0 ? resolved.referenceImages : undefined,
        seed,
        size: input.size ?? (shot ? shotSizeFor(asRecord(shot.params)?.size) : undefined),
      });
      await writeBackImage(
        input.sessionId,
        shot?.id,
        character?.id,
        result.imageUrl,
        resolved.prompt,
      );
      return { status: "succeeded", imageUrl: result.imageUrl, taskId: result.taskId, seed };
    },
    async renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult> {
      const { projectId, userId } = await resolveOwner(input.sessionId);
      const created = await createFilmFromProject({
        userId,
        projectId,
        shotIds: [input.shotId],
      });
      await startFilm(created.id, { skipCompose: true });
      return { status: "submitted", taskId: created.id };
    },

    async startRun({ sessionId, ...runInput }) {
      return startWorkshopRun(sessionId, runInput);
    },
    async submitShotImage(input: RenderShotImageInput): Promise<SubmitTaskResult> {
      try {
        const { projectId, userId } = await resolveOwner(input.sessionId);
        const state = await workshopRepo.getSession(input.sessionId);
        if (!state) {
          return { status: "failed", error: `工坊会话不存在：${input.sessionId}` };
        }
        const workflowId = resolveImageWorkflowId(input.workflowId);
        const shot = input.shotId ? state.shots.find((s) => s.id === input.shotId) : undefined;
        const character = input.characterId
          ? state.characters.find((c) => c.id === input.characterId)
          : undefined;
        if (!shot && !character) {
          return { status: "failed", error: "submitShotImage 需要有效的 shotId 或 characterId" };
        }
        const resolved = resolveImagePrompt(input, state, shot, character);
        const seed = input.seed ?? randomSeed();
        const { taskId } = await createWorkflowRunTask({
          userId,
          workflowId,
          projectId,
          values: {
            prompt: resolved.prompt,
            ...(resolved.negative === undefined ? {} : { negativePrompt: resolved.negative }),
            ...(input.size === undefined
              ? {}
              : {
                  size: input.size ?? (shot ? shotSizeFor(asRecord(shot.params)?.size) : undefined),
                }),
            seed,
            ...(resolved.referenceImages.length === 0
              ? {}
              : { referenceImages: resolved.referenceImages }),
          },
        });
        /* 回写挂在后台（不 await）：提交那一跳 2 秒内回 taskId（验收口径），
         * 产物落镜头 / 角色由后台等待补齐，对客户端透明。 */
        waitImageTaskAndWriteBack(taskId, input, resolved.prompt);
        return { status: "submitted", taskId, seed };
      } catch (error) {
        return { status: "failed", error: errorText(error, "提交生图任务") };
      }
    },

    async submitCompose(input: ComposeInput): Promise<SubmitTaskResult> {
      return submitComposeTask(input);
    },

    async compose(input: ComposeInput): Promise<ComposeResult> {
      return composeBlocking(input);
    },

    async getVideoStatus(input: {
      sessionId: string;
      shotId: string;
    }): Promise<MediaTaskStatus & { pending?: boolean; url?: string }> {
      const state = await workshopRepo.getSession(input.sessionId);
      const shot = state?.shots.find((s) => s.id === input.shotId);
      if (!shot) {
        return { taskId: "", status: "failed", error: `镜头不存在：${input.shotId}` };
      }
      const clip = shot.clipUrl ?? "";
      if (clip.startsWith("task:")) {
        const taskId = clip.slice("task:".length);
        const row = await taskRepository.findById(taskId);
        if (!row) {
          return { taskId, status: "failed", pending: false, error: "任务不存在" };
        }
        const pending = row.status === "QUEUED" || row.status === "RUNNING";
        const status =
          row.status === "SUCCEEDED"
            ? "succeeded"
            : row.status === "FAILED"
              ? "failed"
              : row.status === "RUNNING"
                ? "running"
                : "pending";
        const images = isUnknownArray(row.resultImages) ? row.resultImages : [];
        const first = asRecord(images[0]);
        const url = typeof first?.localPath === "string" ? first.localPath : undefined;
        return { taskId, status, pending, url };
      }
      return {
        taskId: "",
        status: clip ? "succeeded" : "pending",
        pending: false,
        url: clip || undefined,
      };
    },

    async getTaskStatus(taskId: string): Promise<MediaTaskStatus> {
      /* 成片合成账本先行：compose 任务不是工作流任务行，taskRepository 查不到。 */
      const compose = composeTasks.get(taskId);
      if (compose) {
        return {
          taskId,
          ...(compose.error === undefined ? {} : { error: compose.error }),
          ...(compose.filmId === undefined ? {} : { filmId: compose.filmId }),
          ...(compose.missingShots === undefined ? {} : { missingShots: compose.missingShots }),
          ...(compose.outputPath === undefined ? {} : { videoUrl: compose.outputPath }),
          status: compose.status,
        };
      }
      /* 进度读数走 execution progress 那一跳（status / progress / resultImages /
       * error 一次取齐），与 `/api/tasks/[id]/stream` 的轮询同源。 */
      const row = await taskRepository.findExecutionProgress(taskId);
      if (!row) {
        return { taskId, status: "failed", error: "任务不存在" };
      }
      const status =
        row.status === "SUCCEEDED"
          ? "succeeded"
          : row.status === "FAILED"
            ? "failed"
            : row.status === "RUNNING"
              ? "running"
              : "pending";
      const first = asRecord(isUnknownArray(row.resultImages) ? row.resultImages[0] : undefined);
      const url = typeof first?.localPath === "string" ? first.localPath : undefined;
      /* progress 是执行侧在写的 0–100 读数；0 视作「还没报」，不造数字。 */
      return {
        taskId,
        status,
        imageUrl: url,
        videoUrl: url,
        ...(row.progress > 0 ? { progress: row.progress } : {}),
        error: row.error ?? undefined,
      };
    },

    async cancelTask(taskId: string): Promise<{ cancelled: boolean }> {
      try {
        await cancelTask(taskId);
        return { cancelled: true };
      } catch {
        return { cancelled: false };
      }
    },
    async reviewScript(input: ReviewScriptInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return reviewScript(userId, projectId);
    },
    async reviseScript(input: ReviseScriptInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const markdown = await reviseScript(userId, projectId);
      return { markdown };
    },
    async reviewShot(input: ReviewShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewContent(userId, projectId, "shot", input.shotId);
      return { verdict };
    },
    async reviewShotImageReview(input: ReviewShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewShotImage(userId, projectId, input.shotId);
      return { verdict };
    },
    async reviewCharacter(input: ReviewCharacterInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewContent(userId, projectId, "character", input.characterId);
      return { verdict };
    },
    async autoselectShot(input: AutoselectShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return autoselectShotImage(userId, projectId, input.shotId, input.taskIds);
    },
    async regenerateShot(input: RegenerateShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      await regenerateShot(userId, projectId, input.shotId, input.mode, input.newPrompt);
      return { ok: true };
    },
  };
}
