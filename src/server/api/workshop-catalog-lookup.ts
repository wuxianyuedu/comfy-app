/**
 * 工坊目录查询（服务端）：按用户列出某类可用工作流 / 风格与技能 slug。
 *
 * 目录读取失败不吞：错误交回 MCP 错误信封，由调用方看到真实原因（而不是一页空数组
 * 被误读成「库里没有可用工作流」）。
 */
import "server-only";

import { primaryModelName } from "~/lib/comfyui/executed-model";
import {
  skillRepository,
  workflowModelTagRepository,
  workflowTemplateRepository,
} from "~/lib/core/repository";
import { BUILTIN_SKILLS } from "~/lib/skills/skills-seed";
import { ensureBuiltinWorkflows } from "~/lib/workflow/builtin-workflows/ensure.server";
import {
  matchesWorkflowCatalogKind,
  referenceSlotsOfWorkflow,
  workflowModesOf,
  type WorkflowCatalogKind,
} from "~/lib/workflow/workflow-catalog";
import {
  getWorkflowType,
  normalizeTaskType,
  resolveWorkflowMode,
} from "~/lib/workflow/workflow-types";
import type {
  WorkshopSkillCatalog,
  WorkshopWorkflowCatalog,
  WorkshopWorkflowCatalogItem,
} from "~/server/mcp/media-executor";
import { loadModeContracts } from "~/lib/workshop/mode-contract.server";

async function tagNamesByTemplate(templateIds: Array<string>): Promise<Map<string, Array<string>>> {
  const rows = await workflowModelTagRepository.getTemplateTagRows(templateIds);
  const byTemplate = new Map<string, Array<string>>();
  for (const row of rows) {
    const names = byTemplate.get(row.templateId) ?? [];
    names.push(row.name);
    byTemplate.set(row.templateId, names);
  }
  return byTemplate;
}

/** 列出当前用户启用且属于 kind 的工作流目录（含内置工作流）。 */
export async function listWorkflowCatalogForUser(
  userId: string,
  kind: WorkflowCatalogKind,
): Promise<WorkshopWorkflowCatalog> {
  await ensureBuiltinWorkflows(userId);
  const rows = await workflowTemplateRepository.listByUser(userId);
  const filtered = rows.filter((row) => matchesWorkflowCatalogKind(row, kind));
  const [tagsByName, contracts] = await Promise.all([
    tagNamesByTemplate(filtered.map((row) => row.id)),
    loadModeContracts(),
  ]);
  const workflows: Array<WorkshopWorkflowCatalogItem> = filtered.map((row) => {
    const typeCode = normalizeTaskType(row.taskType);
    const def = getWorkflowType(typeCode);
    const modelTags = tagsByName.get(row.id) ?? [];
    const fallbackModel = primaryModelName(row.rawJson);
    const models = modelTags.length > 0 ? modelTags : fallbackModel === null ? [] : [fallbackModel];
    return {
      id: row.id,
      name: row.name,
      taskType: row.taskType,
      typeLabel: def?.label ?? row.taskType,
      typeCategory: def?.category ?? "image",
      modes: workflowModesOf(row),
      defaultMode: resolveWorkflowMode({
        defaultMode: row.defaultMode,
        modes: workflowModesOf(row),
        taskType: row.taskType,
      }),
      model: models[0] ?? null,
      models,
      referenceSlots: referenceSlotsOfWorkflow({ contracts, row }),
    };
  });
  return { kind, workflows };
}

function parseSkillTags(raw: string | null | undefined): Array<string> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** 列出可用的风格 / 技能 slug 目录（两者共用 skill slug）。 */
export async function listSkillCatalog(input?: {
  category?: string | undefined;
  q?: string | undefined;
}): Promise<WorkshopSkillCatalog> {
  await skillRepository.ensureBuiltIns(BUILTIN_SKILLS);
  const trimmedQ = input?.q?.trim();
  const rows = await skillRepository.list({
    category: input?.category ?? null,
    q: trimmedQ === undefined || trimmedQ === "" ? undefined : trimmedQ,
  });
  return {
    skills: rows.map((row) => ({
      slug: row.slug,
      name: row.name,
      description: row.description,
      category: row.category,
      tags: parseSkillTags(row.tags),
      recommendedModel: row.recommendedModel ?? null,
    })),
  };
}
