/** FR-TM-07 低清草稿档执行件：只出 0.25M 预览图并落 previewUrl / seed。 */
import type { SizeSpec } from "~/lib/media/size-presets";
import type { PromptDialect, PromptDialectContext } from "~/lib/workshop/prompt-dialect";
import type { Shot } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";
import { generateShotPreview } from "~/server/film/preview";

import { buildShotRenderPlan, type ShotImageOutcome } from "./run-shot-render-plan";

/** 低清草稿档：只出 0.25M 预览图并落 previewUrl / seed，不出正式高清图。 */
export async function generateOneShotDraft(
  shot: Shot,
  row: Production,
  opts: {
    dialectContext?: PromptDialectContext;
    negativeExtra: string;
    projectId: string;
    promptDialect?: PromptDialect;
    size: SizeSpec | null;
    userId: string;
    visualBible: string;
    workflowId: string;
  },
): Promise<ShotImageOutcome> {
  const plan = buildShotRenderPlan(shot, row, opts);
  const seed = plan.seed;
  const previewUrl = await generateShotPreview({
    ...(plan.loras.length === 0 ? {} : { loras: plan.loras }),
    negative: plan.negative || undefined,
    ...(plan.referenceImages.length === 0 ? {} : { referenceImages: plan.referenceImages }),
    projectId: opts.projectId,
    prompt: plan.prompt,
    seed,
    size: plan.size,
    userId: opts.userId,
    workflowId: opts.workflowId,
  });
  if (previewUrl === null) {
    return { error: "低清草稿生成失败", seed, status: "failed" };
  }
  const allWarnings = plan.warnings;
  return {
    previewUrl,
    seed,
    status: "done",
    ...(allWarnings.length === 0 ? {} : { warnings: allWarnings }),
  };
}
