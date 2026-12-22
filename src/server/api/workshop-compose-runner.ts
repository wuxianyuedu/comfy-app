/**
 * 工坊媒体执行器里的成片合成阶段：合成清单 + 应用内成片管线。
 * 独立成模块，避免 `workshop-media-executor.ts` 继续膨胀越过 400 行硬闸。
 */
import type { ComposeInput, ComposeMissingShot } from "~/server/mcp/media-executor";
import { runWorkshopCompose } from "~/server/film/workshop-compose";
import * as orchestrator from "~/server/workshop/orchestrator";

export type ComposeTaskRecord = {
  error?: string;
  filmId?: string;
  missingShots?: Array<ComposeMissingShot>;
  outputPath?: string;
  planPath?: string;
  renderNote?: string;
  status: "failed" | "pending" | "running" | "succeeded";
};

export type ComposeExecution = {
  error?: string;
  filmId?: string;
  missingShots: Array<ComposeMissingShot>;
  outputPath?: string;
  planPath: string;
  renderNote?: string;
  status: "failed" | "succeeded";
};

/** 一次成片合成：先落合成清单；render=true 时交给应用内成片管线。 */
export async function executeWorkshopCompose(
  sessionId: string,
  owner: { projectId: string; userId: string } | undefined,
  input: ComposeInput,
): Promise<ComposeExecution> {
  const planned = await orchestrator.composeFinal(sessionId, {
    render: false,
    title: input.title,
  });
  if (input.render !== true) {
    return { missingShots: [], planPath: planned.planPath, status: "succeeded" };
  }
  if (owner === undefined) {
    return {
      error: "工坊会话未绑定应用项目（projectId 为空），无法把成片交给应用成片管线",
      missingShots: [],
      planPath: planned.planPath,
      status: "failed",
    };
  }
  return runWorkshopCompose({
    input: {
      fps: input.fps,
      resolution: input.resolution,
      strict: input.strict,
      title: input.title,
    },
    plan: planned.plan,
    planPath: planned.planPath,
    projectId: owner.projectId,
    sessionId,
    userId: owner.userId,
  });
}

export function composeRecordOf(result: ComposeExecution): ComposeTaskRecord {
  if (result.status === "succeeded") {
    return {
      ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
      ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
      ...(result.outputPath === undefined ? {} : { outputPath: result.outputPath }),
      planPath: result.planPath,
      ...(result.renderNote === undefined ? {} : { renderNote: result.renderNote }),
      status: "succeeded",
    };
  }
  return {
    error: result.error ?? "成片合成失败",
    ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
    ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
    planPath: result.planPath,
    status: "failed",
  };
}
