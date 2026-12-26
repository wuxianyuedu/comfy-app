/** 逐镜生图 / 草稿共用的渲染计划组装与结果形状（从 run-images 拆出守住文件行数）。 */
import { planShotImage } from "~/lib/workshop/shot-media-plan";
import type { SizeSpec } from "~/lib/media/size-presets";
import type { Shot } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

export type ShotImageOutcome = {
  clearPreview?: boolean;
  error?: string;
  imageUrl?: string;
  previewUrl?: string;
  seed?: number;
  status: "done" | "failed";
  warnings?: Array<string>;
};

export type ShotRenderPlan = {
  loras: ReturnType<typeof planShotImage>["loras"];
  negative: string;
  prompt: string;
  referenceImages: Array<string>;
  seed: number;
  size: SizeSpec;
  warnings: Array<string>;
};

/** 草图与正式图共用同一份组装结果（与 MCP / 界面共享 `planShotImage` 纯口径）。 */
export function buildShotRenderPlan(
  shot: Shot,
  row: Production,
  opts: { negativeExtra: string; size: SizeSpec | null; visualBible: string },
): ShotRenderPlan {
  const characters = Array.isArray(row.characters) ? row.characters : [];
  const plan = planShotImage(
    shot,
    characters,
    { negativeExtra: opts.negativeExtra, visualBible: opts.visualBible },
    ...(opts.size === null ? [] : [{ size: opts.size }]),
  );
  return {
    loras: plan.loras,
    negative: plan.negative ?? "",
    prompt: plan.prompt,
    referenceImages: plan.referenceImages,
    seed: plan.seed,
    size: plan.size,
    warnings: plan.warnings,
  };
}
