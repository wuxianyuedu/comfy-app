/**
 * 成片口型工作流解析：影片配置的 workflow 库 id 优先，缺失时回落全局
 * `data/workshop-comfy-settings.json` 的 lipSyncWorkflow（旧配置继续作缺省）。
 */
import "server-only";

import { workflowTemplateRepository } from "~/lib/core/repository";
import { hasAudioPlaceholder } from "~/lib/film/lip-sync";
import { normalizeTaskType, getWorkflowType } from "~/lib/workflow/workflow-types";
import { lipSyncWorkflowTemplate } from "~/server/workshop/comfyui";

export type LipSyncWorkflowOption = { id: string; name: string };

/** 口型工作流判据所需的最小行形状。 */
export type WorkflowRowLike = {
  enabled?: boolean;
  name: string;
  rawJson?: unknown;
  taskType?: string | null;
};

/** 候选口型工作流：工作流库里启用的视频工作流，且模板声明了 `{{audio}}` 占位。 */
export function isLipSyncWorkflowRow(row: WorkflowRowLike): boolean {
  if (row.enabled === false) {
    return false;
  }
  const taskType = typeof row.taskType === "string" ? normalizeTaskType(row.taskType) : "";
  if (getWorkflowType(taskType)?.category !== "video") {
    return false;
  }
  return hasAudioPlaceholder(row.rawJson);
}

export async function listLipSyncWorkflowOptions(
  userId: string,
): Promise<Array<LipSyncWorkflowOption>> {
  const rows = await workflowTemplateRepository.listByUser(userId);
  const options: Array<LipSyncWorkflowOption> = [];
  for (const row of rows) {
    if (isLipSyncWorkflowRow(row)) {
      options.push({ id: row.id, name: row.name });
    }
  }
  return options;
}

export type FilmLipSyncResolution = {
  source: "film" | "global" | "none";
  template: unknown;
  warning?: string | undefined;
  workflowId: string;
};

/**
 * 解析本片生效的口型模板：影片 `lipSyncWorkflowId` 指向的工作流库行优先，
 * 无效（不存在 / 停用 / 无 audio 占位）时给可见 warning 并回落全局 JSON。
 */
export async function resolveFilmLipSyncTemplate(input: {
  filmLipSyncWorkflowId?: string | null | undefined;
  userId: string;
}): Promise<FilmLipSyncResolution> {
  const workflowId =
    typeof input.filmLipSyncWorkflowId === "string" ? input.filmLipSyncWorkflowId.trim() : "";
  if (workflowId !== "") {
    const row = await workflowTemplateRepository.findByIdForUser(input.userId, workflowId);
    if (row !== null && isLipSyncWorkflowRow(row)) {
      return { source: "film", template: row.rawJson, workflowId };
    }
    const reason =
      row === null
        ? "不存在、已停用或无权使用"
        : row.enabled === false
          ? "已停用"
          : "未声明 {{audio}} 占位";
    const fallback = lipSyncWorkflowTemplate();
    return {
      source: fallback === null ? "none" : "global",
      template: fallback,
      warning: `影片配置的口型工作流 ${workflowId} ${reason} ⇒ 已回落${fallback === null ? "为未配置" : "全局口型配置"}`,
      workflowId: "",
    };
  }
  const template = lipSyncWorkflowTemplate();
  return {
    source: template === null ? "none" : "global",
    template,
    workflowId: "",
  };
}
