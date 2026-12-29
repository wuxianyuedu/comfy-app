/**
 * 应用内工坊媒体执行器：在 Next 进程内直接调用服务端函数。
 *
 * 供 /api/mcp 路由注入；不在 MCP 纯 Node 入口里使用（那条路走 HTTP 客户端）。
 * 这里可以依赖 server-only 模块，因为只在 Next 服务端进程运行。
 * 生图 / 生视频 / 查询 / 取消全部转交 `~/server/workshop-media/shot-media.server`
 *（与 MCP 编排器共用同一条任务系统 / 成片管线）。
 */
import "server-only";

import { taskRepository } from "~/lib/core/repository-task";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { startRun as startWorkshopRun } from "~/server/workshop/orchestrator";
import {
  cancelMediaTask,
  findFilmTaskStatus,
  getShotVideoStatus,
  renderShotImage as renderShotImageTask,
  resolveMediaOwner,
  submitShotImage as submitShotImageTask,
  submitShotVideo,
} from "~/server/workshop-media/shot-media.server";
import { createAudioMediaMethods } from "~/server/api/workshop-audio-executor";
import {
  createCatalogMediaMethods,
  type CatalogMediaMethods,
} from "~/server/api/workshop-catalog-executor";
import { reviewMethods } from "./workshop-media-executor-review";
import { publishLiveActivity } from "~/server/workshop/orchestrator-activity";
import type {
  ComposeInput,
  ComposeResult,
  MediaTaskStatus,
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  SubmitTaskResult,
  WorkshopMediaExecutor,
} from "~/server/mcp/media-executor";
import {
  composeRecordOf,
  executeWorkshopCompose,
  prepareWorkshopCompose,
  renderPreparedWorkshopCompose,
  type ComposeTaskRecord,
} from "~/server/api/workshop-compose-runner";

// ── 提交即回（ISSUE 7032）：生图 / 成片合成的后台两段 ─────────────────────
// MCP 客户端默认 60s 就超时；长任务不许在一次工具调用里同步等结果。提交那一跳
// 只建任务行 / 挂后台，产物与进度经 `getTaskStatus` 查询（MCP 面 = poll_task）。

/** 成片合成任务的进程内账本（`compose:<sessionId>` ⇒ 状态）：合成不是工作流库
 *  任务行（无 task 表行），taskRepository 查不到 ⇒ 单独记。键含会话号，同会话
 *  重复提交以最后一次为准（合成幂等覆盖成片产物）。 */
const composeTasks = new Map<string, ComposeTaskRecord>();

async function submitComposeTask(input: ComposeInput): Promise<SubmitTaskResult> {
  /* 提交前同步预检：零镜头 / strict 缺镜直接回可行动错误，不建任务、不落活性。 */
  const prepared = await prepareWorkshopCompose(input.sessionId, input);
  if (!prepared.ok) {
    return {
      error: prepared.error,
      ...(prepared.missingShots.length === 0 ? {} : { missingShots: prepared.missingShots }),
      status: "failed",
    };
  }
  const taskId = `compose:${input.sessionId}`;
  let owner: { projectId: string; userId: string } | undefined;
  if (input.render === true) {
    try {
      owner = await resolveMediaOwner(input.sessionId);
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
      const result = await renderPreparedWorkshopCompose(input.sessionId, owner, input, prepared);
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
    const owner = input.render === true ? await resolveMediaOwner(input.sessionId) : undefined;
    const result = await executeWorkshopCompose(input.sessionId, owner, input);
    return {
      ...(result.error === undefined ? {} : { error: result.error }),
      ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
      ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
      ...(result.outputPath === undefined ? {} : { outputPath: result.outputPath }),
      ...(result.planPath === undefined ? {} : { planPath: result.planPath }),
      ...(result.renderNote === undefined ? {} : { renderNote: result.renderNote }),
      status: result.status,
    };
  } catch (error) {
    return { error: errorText(error, "成片合成"), status: "failed" };
  }
}

/** 统一任务状态映射：超时与取消都并入 failed，未知状态按 pending 兜底。 */
function mediaTaskStatusOf(status: string): "failed" | "pending" | "running" | "succeeded" {
  if (status === "SUCCEEDED") {
    return "succeeded";
  }
  if (status === "FAILED" || status === "TIMEOUT" || status === "CANCELLED") {
    return "failed";
  }
  return status === "RUNNING" ? "running" : "pending";
}

export function createAppMediaExecutor(): WorkshopMediaExecutor & CatalogMediaMethods {
  return {
    async renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
      return renderShotImageTask(input);
    },
    async renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult> {
      return submitShotVideo(input);
    },

    async startRun({ sessionId, ...runInput }) {
      return startWorkshopRun(sessionId, runInput);
    },
    async submitShotImage(input: RenderShotImageInput): Promise<SubmitTaskResult> {
      return submitShotImageTask(input);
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
    }): Promise<MediaTaskStatus & { pending?: boolean | undefined; url?: string | undefined }> {
      return getShotVideoStatus(input);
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
      /* 视频任务句柄实际是成片 id：先按成片查（也认 film: 前缀），再落工作流任务行。 */
      const filmStatus = await findFilmTaskStatus(taskId);
      if (filmStatus) {
        return filmStatus;
      }
      /* 进度读数走 execution progress 那一跳（status / progress / resultImages /
       * error 一次取齐），与 `/api/tasks/[id]/stream` 的轮询同源。 */
      const row = await taskRepository.findExecutionProgress(taskId);
      if (!row) {
        return { taskId, status: "failed", error: "任务不存在" };
      }
      const status = mediaTaskStatusOf(row.status);
      const first = asRecord(isUnknownArray(row.resultImages) ? row.resultImages[0] : undefined);
      const url = typeof first?.["localPath"] === "string" ? first["localPath"] : undefined;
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
      return cancelMediaTask(taskId);
    },
    ...createAudioMediaMethods(resolveMediaOwner),
    ...createCatalogMediaMethods(),
    ...reviewMethods(resolveMediaOwner),
  };
}
