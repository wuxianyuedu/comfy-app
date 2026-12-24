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
import { randomSeed } from "~/lib/comfyui/random-seed";
import { errorText } from "~/lib/error-message";
import { shotSizeFor } from "~/lib/film/film-size";
import type { SizeSpec } from "~/lib/media/size-presets";
import { appendPromptOnce } from "~/lib/workshop/prompt-builder";
import { collectCharacterLoras } from "~/lib/workshop/character-loras";
import { asRecord } from "~/lib/is-record";
import {
  approvableShotIds,
  characterIdsOf,
  checkStoryboardQuality,
  shotSeedOf,
} from "~/lib/workshop/storyboard-quality";
import {
  performanceFrameRefsOf,
  portraitRefsOf,
  threeViewRefsOf,
} from "~/lib/workshop/acting-reference";
import {
  normalizeReferenceRoles,
  orderedReferences,
  referenceRoleAnnotation,
} from "~/lib/workshop/reference-roles";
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

type ShotImageOutcome = {
  clearPreview?: boolean;
  error?: string;
  imageUrl?: string;
  previewUrl?: string;
  seed?: number;
  status: "done" | "failed";
  warnings?: Array<string>;
};

type ShotRenderPlan = {
  loras: ReturnType<typeof collectCharacterLoras>;
  negative: string;
  prompt: string;
  referenceImages: Array<string>;
};

/** 草图与正式图共用同一份组装结果（提示词 + 角色标注 + LoRA + 参考图）。 */
function buildShotRenderPlan(
  shot: Shot,
  row: Production,
  opts: { negativeExtra: string; visualBible: string },
): ShotRenderPlan {
  const basePrompt = appendPromptOnce(shot.prompt, opts.visualBible);
  const negative = appendPromptOnce(shot.negativePrompt || "", opts.negativeExtra);
  const loras = collectCharacterLoras(
    Array.isArray(row.characters) ? row.characters : [],
    shot.characterIds,
  );
  const shotImages = shot.referenceImages ?? [];
  const roles = normalizeReferenceRoles(shot.referenceRoles, shotImages.length);
  const references = orderedReferences({
    performance: performanceFrameRefsOf(row.characters, shot.characterIds),
    portraits: portraitRefsOf(row.characters, shot.characterIds),
    shotImages,
    shotRoles: roles,
    threeViews: threeViewRefsOf(row.characters, shot.characterIds),
  });
  const annotation = referenceRoleAnnotation(
    references.map((reference) => reference.role),
    true,
  );
  return {
    loras,
    negative,
    prompt: annotation === "" ? basePrompt : `${basePrompt}, ${annotation}`,
    referenceImages: references.map((reference) => reference.url),
  };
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
    negativeExtra: string;
    projectId: string;
    size: SizeSpec | null;
    userId: string;
    visualBible: string;
    workflowId: string;
  },
): Promise<ShotImageOutcome> {
  const plan = buildShotRenderPlan(shot, row, opts);
  const finalSize = shotSizeFor(opts.size ?? asRecord(shot.params)?.size);
  const storedSeed = shotSeedOf(shot.params);
  const seed = storedSeed ?? randomSeed();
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
    return {
      ...baseOutcome,
      imageUrl,
      status: "done",
      ...(warnings === undefined ? {} : { warnings }),
    };
  } catch (error: unknown) {
    const reason = errorText(error, "生图失败");
    logger.warn(`[run] project=${opts.projectId} 镜头 ${shot.id} ${reason}`);
    return { ...baseOutcome, error: reason, status: "failed" };
  }
}

/** 主调用点：`render_images` 动作。 */
export async function execImages(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
  io: {
    onProgress?: (done: number, total: number) => Promise<void>;
    shotIds: Array<string>;
    view: ProductionRunView;
  },
): Promise<ImageExecResult> {
  const { view, shotIds, onProgress } = io;
  if (!run.imageWorkflowId) {
    return { ok: false, error: "缺少图类工作流（imageWorkflowId），无法逐镜生图" };
  }
  const shots = isShotArray(row.shots) ? row.shots : [];
  /* 分镜质量口径：其余问题只记日志；「镜头指向不存在的角色」在自主链路升级为阻断——
   * 角色引用不可达时定妆照/三视图/表演参考全取不到，再花分钟级生图只会产出无一致性保障的图。 */
  const issues = checkStoryboardQuality({
    characterIds: characterIdsOf(row.characters),
    shots: shots.map((shot) => ({
      axisSide: shot.axisSide,
      characterIds: shot.characterIds,
      description: shot.description,
      dialogue: shot.dialogue,
      duration: shot.duration,
      prompt: shot.prompt,
      screenDirection: shot.screenDirection,
      shotType: shot.shotType,
    })),
  });
  if (issues.length > 0) {
    logger.warn(`分镜质量口径：${issues.map((issue) => issue.message).join("；")}`);
  }
  const unresolved = issues.filter((issue) => issue.kind === "unknown-character");
  if (unresolved.length > 0) {
    return {
      ok: false,
      error: `分镜角色引用不可达，停止逐镜生图：${unresolved.map((issue) => issue.message).join("；")}`,
    };
  }
  const blocked = new Set(approvableShotIds(shots).blocked);
  const want = new Set(shotIds.filter((id) => !blocked.has(id)));
  /* 先收集本轮产出、不落库：生图是分钟级慢 IO，必须留在内容写锁外；锁内只做「重读最新 shots → 叠加本轮产出 → 写回」。 */
  const produced = new Map<string, ShotImageOutcome>();
  const warnings = new Set<string>();
  let doneSoFar = 0;
  for (const shot of shots) {
    if (!want.has(shot.id)) {
      continue;
    }
    const result = await generateOneShotImage(shot, row, {
      negativeExtra: run.negativeExtra || row.negativeExtra || "",
      projectId,
      size: run.size,
      userId,
      visualBible: run.visualBible || row.visualBible || "",
      workflowId: run.imageWorkflowId,
    });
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
  const baseSummary = `逐镜生图：${doneCount} 成功${failedCount > 0 ? ` / ${failedCount} 失败` : ""}${skippedCount > 0 ? ` / ${skippedCount} 镜未批准已跳过` : ""}`;
  const runBase = markActionProcessed(run, view, { kind: "render_images", shotIds: [...want] });
  const runWithFailures = appendShotFailureSteps(runBase, shots, produced);
  return {
    ok: true,
    ...summarizeWarnings(baseSummary, warnings),
    run: runWithFailures,
  };
}
