import { workflowTemplateRepository } from "~/lib/core/repository";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import {
  normalizePromptDialect,
  resolvePromptDialect,
  type PromptDialect,
  type PromptDialectContext,
  type PromptDialectResolution,
} from "~/lib/workshop/prompt-dialect";

export type WorkflowDialectInput = {
  ctx: PromptDialectContext;
  declared: PromptDialect | null;
};

/** 读工作流条目的方言声明与推断上下文（工作流不存在 / 读失败时回落空上下文）。 */
export async function workflowDialectInput(
  userId: string,
  workflowId: string,
): Promise<WorkflowDialectInput> {
  try {
    const row = await workflowTemplateRepository.findByIdForUser(userId, workflowId);
    if (!row) {
      return { ctx: {}, declared: null };
    }
    return {
      ctx: {
        modes: parseModesJson(row.modes),
        taskType: row.taskType,
        workflowName: row.name,
      },
      declared: normalizePromptDialect(row.promptDialect),
    };
  } catch {
    /* catch-ignore: 工作流条目读取失败不阻断生图，按缺省方言推断 */
    return { ctx: {}, declared: null };
  }
}

/** 按工作流条目解析生图方言（声明优先，缺省按底模族推断；读不到时回落缺省短句）。 */
export async function resolveWorkflowPromptDialect(
  userId: string,
  workflowId: string,
): Promise<PromptDialectResolution> {
  const { ctx, declared } = await workflowDialectInput(userId, workflowId);
  return resolvePromptDialect(declared, ctx);
}

export function dialectReportOf(resolution: PromptDialectResolution): {
  promptDialect: PromptDialectResolution["dialect"];
  promptDialectReason: string;
  promptDialectSource: PromptDialectResolution["source"];
} {
  return {
    promptDialect: resolution.dialect,
    promptDialectReason: resolution.reason,
    promptDialectSource: resolution.source,
  };
}
