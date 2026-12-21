/**
 * 应用内工坊媒体执行器：在 Next 进程内直接调用服务端函数。
 *
 * 供 /api/mcp 路由注入；不在 MCP 纯 Node 入口里使用（那条路走 HTTP 客户端）。
 * 这里可以依赖 server-only 模块，因为只在 Next 服务端进程运行。
 */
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
import { createFilmFromProject, startFilm } from "~/server/film/orchestrator";
import * as workshopRepo from "~/server/workshop/repository";
import * as orchestrator from "~/server/workshop/orchestrator";

import type {
  ComposeInput,
  ComposeResult,
  MediaTaskStatus,
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  WorkshopMediaExecutor,
} from "./media-executor";

function pickPrompt(shot: { description: string; negativePrompt?: string; prompt?: string }): {
  negative?: string;
  prompt: string;
} {
  return {
    prompt: shot.prompt || shot.description,
    negative: shot.negativePrompt || undefined,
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

async function resolveImageWorkflowId(explicit?: string): Promise<string> {
  if (explicit !== undefined && explicit !== "") {
    return explicit;
  }
  throw new Error("缺少图类工作流：请在调用时传 workflowId");
}

function resolveImagePrompt(
  input: RenderShotImageInput,
  state: NonNullable<Awaited<ReturnType<typeof workshopRepo.getSession>>>,
  shot:
    | {
        characterIds?: Array<string>;
        description: string;
        negativePrompt?: string;
        params?: unknown;
        prompt?: string;
        referenceImages?: Array<string>;
        referenceRoles?: Array<string>;
      }
    | undefined,
  character:
    | {
        age?: string;
        appearance?: string;
        description?: string;
        gender?: string;
        name: string;
        personality?: string;
        role?: string;
      }
    | undefined,
): { negative?: string; prompt: string; referenceImages: Array<string> } {
  if (shot) {
    const p = pickPrompt(shot);
    const shotImages = input.referenceImages ?? shot.referenceImages ?? [];
    const roles = normalizeReferenceRoles(
      input.referenceRoles ?? shot.referenceRoles,
      shotImages.length,
    );
    const refs = orderedReferences({
      performance: performanceRefsOf(state.characters, shot.characterIds ?? []),
      shotImages,
      shotRoles: roles,
      threeViews: threeViewRefsOf(state.characters, shot.characterIds ?? []),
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
  if (!character) throw new Error("renderShotImage 需要有效的 shotId 或 characterId");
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
  if (!fresh) return;
  if (shotId) {
    const target = fresh.shots.find((s) => s.id === shotId);
    if (target) {
      target.imageUrl = imageUrl;
      target.status = "done";
    }
  } else if (characterId) {
    const target = fresh.characters.find((c) => c.id === characterId);
    if (target) target.positivePrompt = prompt;
  }
  await workshopRepo.updateState(sessionId, fresh);
}

export function createAppMediaExecutor(): WorkshopMediaExecutor {
  return {
    async renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
      const { projectId, userId } = await resolveOwner(input.sessionId);
      const state = await workshopRepo.getSession(input.sessionId);
      if (!state) return { status: "failed" };
      const workflowId = await resolveImageWorkflowId(input.workflowId);
      const shot = input.shotId ? state.shots.find((s) => s.id === input.shotId) : undefined;
      const character = input.characterId
        ? state.characters.find((c) => c.id === input.characterId)
        : undefined;
      if (!shot && !character) throw new Error("renderShotImage 需要有效的 shotId 或 characterId");

      const resolved = resolveImagePrompt(input, state, shot, character);
      const result = await synthesizeFirstFrame({
        userId,
        workflowId,
        prompt: resolved.prompt,
        negative: resolved.negative,
        projectId,
        referenceImages: resolved.referenceImages.length > 0 ? resolved.referenceImages : undefined,
        seed: input.seed ?? randomSeed(),
        size: input.size ?? (shot ? shotSizeFor(asRecord(shot.params)?.size) : undefined),
      });
      await writeBackImage(
        input.sessionId,
        shot?.id,
        character?.id,
        result.imageUrl,
        resolved.prompt,
      );
      return { status: "succeeded", imageUrl: result.imageUrl, taskId: result.taskId };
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

    async compose(input: ComposeInput): Promise<ComposeResult> {
      const r = await orchestrator.composeFinal(input.sessionId, {
        render: input.render,
        title: input.title,
      });
      return {
        status: "succeeded",
        outputPath: r.outputPath,
        planPath: r.planPath,
        renderNote: r.renderNote,
      };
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
      const row = await taskRepository.findById(taskId);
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
      const images = isUnknownArray(row.resultImages) ? row.resultImages : [];
      const first = asRecord(images[0]);
      const url = typeof first?.localPath === "string" ? first.localPath : undefined;
      return { taskId, status, imageUrl: url, videoUrl: url, error: row.error ?? undefined };
    },

    async cancelTask(taskId: string): Promise<{ cancelled: boolean }> {
      try {
        await cancelTask(taskId);
        return { cancelled: true };
      } catch {
        return { cancelled: false };
      }
    },
  };
}
