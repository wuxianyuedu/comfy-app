import type { ProductionRun } from "./run-types";

/** 控制路由写回时保留引擎进度字段（控制态与进度态分治）；同时清空活性步骤。 */
export function preserveProgress(
  current: ProductionRun,
  patch: Partial<ProductionRun>,
): ProductionRun {
  return {
    ...current,
    ...patch,
    stage: current.stage,
    log: current.log,
    processedShotRev: current.processedShotRev,
    autoReview: patch.autoReview ?? current.autoReview,
    reviewedShotRev: current.reviewedShotRev,
    reviewAttempts: current.reviewAttempts,
    scriptReviewDigest: current.scriptReviewDigest,
    scriptReviewAttempts: current.scriptReviewAttempts,
    scriptRevisionPending: current.scriptRevisionPending,
    storyboardScriptDigest: current.storyboardScriptDigest,
    filmStartedAt: current.filmStartedAt,
    currentStep: patch.currentStep ?? null,
    updatedAt: new Date().toISOString(),
  };
}
