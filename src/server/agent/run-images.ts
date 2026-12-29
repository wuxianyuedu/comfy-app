/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * run 逐镜生图执行器（ISSUE #5216 从 run-engine 拆出）：它跟着「草图预览 / 镜头级审批 /
 * 正式生图怎么落盘」这一维动，run-engine 跟着循环控制动。先出草图再出正式图；
 * `approved === false` 的镜头直接跳过，规划器不会把它们交进来，这里再兜一层。
 */
import "server-only";

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { errorText } from "~/lib/error-message";
import type { SizeSpec } from "~/lib/media/size-presets";
import {
  approvableShotIds,
  characterIdsOf,
  checkStoryboardQuality,
  shotSeedOf,
  storyboardDurationReadout,
} from "~/lib/workshop/storyboard-quality";
import { targetDurationSecOfProject } from "./review-script-target";
import {
  appendRunStep,
  markActionProcessed,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { generateShotPreview } from "~/server/film/preview";
import type { Shot } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";
import { stagePolicySize } from "~/lib/production/skill-stage-policy-ref";
import { resolveRunStagePolicy, runRequestedSkillSlug } from "./run-skill-policy";
import { generateOneShotDraft } from "./run-image-draft";
import { workflowDialectInput } from "~/server/workshop-media/workflow-dialect.server";
import type { PromptDialect, PromptDialectContext } from "~/lib/workshop/prompt-dialect";
import {
  buildShotRenderPlan,
  type ShotImageOutcome,
  type ShotRenderPlan,
} from "./run-shot-render-plan";

export type ImageExecResult = {
  error?: string;
  ok: boolean;
  run?: ProductionRun;
  skipLog?: boolean;
  summary?: string;
  warnings?: Array<string>;
};

/** 与引擎同口径的镜头数组守卫（外来 JSON 只判数组这一层）。 */
function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}

function collectWarnings(target: Set<string>, warnings: ReadonlyArray<string> | undefined): void {
  if (warnings === undefined) {
    return;
  }
  for (const warning of warnings) {
    target.add(warning);
  }
}

function summarizeWarnings(
  baseSummary: string,
  warnings: ReadonlySet<string>,
): { summary: string; warnings?: Array<string> } {
  const list = [...warnings];
  if (list.length === 0) {
    return { summary: baseSummary };
  }
  return { summary: `${baseSummary}；${list.join("；")}`, warnings: list };
}

async function previewForShot(
  shot: Shot,
  plan: ShotRenderPlan,
  opts: {
    finalSize: SizeSpec;
    hasStoredSeed: boolean;
    projectId: string;
    seed: number;
    userId: string;
    workflowId: string;
  },
): Promise<{ clearPreview: boolean; previewUrl?: string }> {
  const hasPreview = shot.previewUrl !== undefined && shot.previewUrl !== "";
  /* 已有草图且带种子才复用；旧数据缺种子（无法证明与正式图同源）则用新种子重出一张。 */
  if (hasPreview && opts.hasStoredSeed) {
    return { clearPreview: false };
  }
  const preview = await generateShotPreview({
    ...(plan.loras.length === 0 ? {} : { loras: plan.loras }),
    negative: plan.negative || undefined,
    ...(plan.referenceImages.length === 0 ? {} : { referenceImages: plan.referenceImages }),
    seed: opts.seed,
    size: opts.finalSize,
    projectId: opts.projectId,
    prompt: plan.prompt,
    userId: opts.userId,
    workflowId: opts.workflowId,
  });
  if (preview !== null) {
    return { clearPreview: false, previewUrl: preview };
  }
  /* 重出失败且原草图无法配对时清掉旧草图，避免审批看到的仍是错配那张。 */
  return { clearPreview: hasPreview };
}

function appendShotFailureSteps(
  run: ProductionRun,
  shots: ReadonlyArray<Shot>,
  produced: ReadonlyMap<string, ShotImageOutcome>,
): ProductionRun {
  let next = run;
  const start = Date.now();
  let offset = 0;
  for (const shot of shots) {
    const item = produced.get(shot.id);
    if (item?.status !== "failed" || item.error === undefined) {
      continue;
    }
    next = appendRunStep(next, {
      detail: `镜头 ${shot.id} ${item.error}`,
      kind: "render_images",
      ok: false,
      ts: new Date(start + offset).toISOString(),
    });
    offset += 1;
  }
  return next;
}

async function generateOneShotImage(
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
  const finalSize = plan.size;
  const storedSeed = shotSeedOf(shot.params);
  const seed = plan.seed;
  const { clearPreview, previewUrl } = await previewForShot(shot, plan, {
    finalSize,
    hasStoredSeed: storedSeed !== null,
    projectId: opts.projectId,
    seed,
    userId: opts.userId,
    workflowId: opts.workflowId,
  });
  const baseOutcome = {
    ...(clearPreview ? { clearPreview: true } : {}),
    ...(previewUrl === undefined ? {} : { previewUrl }),
    seed,
  };
  try {
    const { imageUrl, warnings } = await synthesizeFirstFrame({
      userId: opts.userId,
      workflowId: opts.workflowId,
      ...(plan.loras.length === 0 ? {} : { loras: plan.loras }),
      prompt: plan.prompt,
      negative: plan.negative || undefined,
      projectId: opts.projectId,
      referenceImages: plan.referenceImages,
      seed,
      /* run 指定了画幅就优先用它；否则沿用镜头 params 里的尺寸表达。 */
      size: finalSize,
    });
    const allWarnings = [...plan.warnings, ...(warnings ?? [])];
    return {
      ...baseOutcome,
      imageUrl,
      status: "done",
      ...(allWarnings.length === 0 ? {} : { warnings: allWarnings }),
    };
  } catch (error: unknown) {
    const reason = errorText(error, "生图失败");
    logger.warn(`[run] project=${opts.projectId} 镜头 ${shot.id} ${reason}`);
    return { ...baseOutcome, error: reason, status: "failed" };
  }
}

function storyboardQualityReport(
  row: Production,
  shots: Array<Shot>,
  targetDurationSec: number | null,
): {
  durationReadout: ReturnType<typeof storyboardDurationReadout>;
  error: string | null;
} {
  const shotInputs = shots.map((shot) => ({
    axisSide: shot.axisSide,
    characterIds: shot.characterIds,
    description: shot.description,
    dialogue: shot.dialogue,
    duration: shot.duration,
    id: shot.id,
    index: shot.index,
    prompt: shot.prompt,
    sceneId: shot.sceneId,
    screenDirection: shot.screenDirection,
    shotType: shot.shotType,
  }));
  const issues = checkStoryboardQuality({
    characterIds: characterIdsOf(row.characters),
    ...(Array.isArray(row.scenes) ? { sceneIds: characterIdsOf(row.scenes) } : {}),
    shots: shotInputs,
    targetDurationSec,
  });
  const durationReadout = storyboardDurationReadout(shotInputs, targetDurationSec);
  if (issues.length > 0) {
    logger.warn(`分镜质量口径：${issues.map((issue) => issue.message).join("；")}`);
  }
  const blocking = issues.filter((issue) => issue.severity === "blocking");
  return {
    durationReadout,
    error:
      blocking.length === 0
        ? null
        : `分镜质量判据未通过，停止逐镜生图：${blocking.map((issue) => issue.message).join("；")}`,
  };
}

function wantedShotIds(shots: Array<Shot>, shotIds: Array<string>): Set<string> {
  const blocked = new Set(
    approvableShotIds(
      shots.map((shot) => ({
        id: shot.id,
        ...(shot.approved === undefined ? {} : { approved: shot.approved }),
      })),
    ).blocked,
  );
  return new Set(shotIds.filter((id) => !blocked.has(id)));
}

function imageStageInputs(
  run: ProductionRun,
  row: Production,
  skillPolicy: Awaited<ReturnType<typeof resolveRunStagePolicy>>,
): {
  fallbackWarning: string;
  negativeExtra: string;
  size: ReturnType<typeof stagePolicySize>;
  visualBible: string;
} {
  const visualBible = [run.visualBible || row.visualBible || "", skillPolicy.promptFragment]
    .filter((part) => part !== "")
    .join(", ");
  const negativeExtra = [run.negativeExtra || row.negativeExtra || "", skillPolicy.negativePrompt]
    .filter((part) => part !== "")
    .join(", ");
  const fallbackWarning =
    runRequestedSkillSlug(run) !== "" &&
    skillPolicy.source === "default" &&
    skillPolicy.fallbackReason !== ""
      ? `Skill 策略回落：${skillPolicy.fallbackReason}`
      : "";
  return {
    fallbackWarning,
    negativeExtra,
    size: run.size ?? stagePolicySize(skillPolicy),
    visualBible,
  };
}

/** 主调用点：`render_images` 动作。 */
export async function execImages(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
  io: {
    imageTier?: "draft" | "final";
    onProgress?: (done: number, total: number) => Promise<void>;
    shotIds: Array<string>;
    view: ProductionRunView;
  },
): Promise<ImageExecResult> {
  const { view, shotIds, onProgress } = io;
  const imageTier = io.imageTier ?? "final";
  if (!run.imageWorkflowId) {
    return { ok: false, error: "缺少图类工作流（imageWorkflowId），无法逐镜生图" };
  }
  const shots = isShotArray(row.shots) ? row.shots : [];
  const targetDurationSec = await targetDurationSecOfProject(projectId);
  /* 分镜质量口径：blocking 项在昂贵生图前阻断并逐条写明可行动原因，warning 项只记日志。 */
  const quality = storyboardQualityReport(row, shots, targetDurationSec);
  if (quality.error !== null) {
    return { ok: false, error: quality.error };
  }
  const want = wantedShotIds(shots, shotIds);
  const skillPolicy = await resolveRunStagePolicy(run, "shots", { projectId });
  const stageInputs = imageStageInputs(run, row, skillPolicy);
  /* 先收集本轮产出、不落库：生图是分钟级慢 IO，必须留在内容写锁外；锁内只做「重读最新 shots → 叠加本轮产出 → 写回」。 */
  const produced = new Map<string, ShotImageOutcome>();
  const warnings = new Set<string>();
  if (stageInputs.fallbackWarning !== "") {
    warnings.add(stageInputs.fallbackWarning);
  }
  let doneSoFar = 0;
  const dialectInput = await workflowDialectInput(userId, run.imageWorkflowId);
  for (const shot of shots) {
    if (!want.has(shot.id)) {
      continue;
    }
    const renderOpts = {
      dialectContext: dialectInput.ctx,
      negativeExtra: stageInputs.negativeExtra,
      projectId,
      ...(dialectInput.declared === null ? {} : { promptDialect: dialectInput.declared }),
      size: stageInputs.size,
      userId,
      visualBible: stageInputs.visualBible,
      workflowId: run.imageWorkflowId,
    };
    const result =
      imageTier === "draft"
        ? await generateOneShotDraft(shot, row, renderOpts)
        : await generateOneShotImage(shot, row, renderOpts);
    produced.set(shot.id, result);
    collectWarnings(warnings, result.warnings);

    doneSoFar += 1;
    if (onProgress) {
      await onProgress(doneSoFar, want.size);
    }
  }
  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    const freshShots = isShotArray(fresh?.shots) ? fresh.shots : [];
    const merged = freshShots.map((shot) => {
      const p = produced.get(shot.id);
      if (p === undefined) {
        return shot;
      }
      const previewUrl = p.clearPreview === true ? "" : p.previewUrl;
      return {
        ...shot,
        ...(p.imageUrl === undefined ? {} : { imageUrl: p.imageUrl }),
        ...(previewUrl === undefined ? {} : { previewUrl }),
        ...(p.seed === undefined ? {} : { params: { ...shot.params, seed: p.seed } }),
        status: p.status,
      };
    });
    await productionRepository.patchContent(userId, projectId, { shots: merged });
  });
  const doneCount = [...produced.values()].filter((p) => p.status === "done").length;
  const failedCount = want.size - doneCount;
  const skippedCount = shotIds.length - want.size;
  const tierLabel = imageTier === "draft" ? "低清草稿" : "逐镜生图";
  const baseSummary = `${tierLabel}：${doneCount} 成功${failedCount > 0 ? ` / ${failedCount} 失败` : ""}${skippedCount > 0 ? ` / ${skippedCount} 镜未批准已跳过` : ""}${quality.durationReadout === null ? "" : `；${quality.durationReadout.message}`}`;
  const runBase = markActionProcessed(run, view, {
    imageTier,
    kind: "render_images",
    shotIds: [...want],
  });
  const runWithFailures = appendShotFailureSteps(runBase, shots, produced);
  return {
    ok: true,
    ...summarizeWarnings(baseSummary, warnings),
    run: runWithFailures,
  };
}
