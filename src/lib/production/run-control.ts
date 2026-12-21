import type { ProductionRun, RunStatus } from "./run-types";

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

/** run 控制面四个动词（pause / resume / approve / cancel）。 */
export type RunControlVerb = "pause" | "resume" | "approve" | "cancel";

/** `runControlDecision` 的裁决形状：noop=原样回显不改库；next=写回的目标状态。 */
export type RunControlDecision =
  | { noop: true; run: ProductionRun }
  | { next: ProductionRun; noop: false };

/** 各动词允许转移的源状态表（与 run.ts 的内联裁决同源，抽出后 tRPC 与 MCP 共用一处）。 */
const CONTROL_FROM: Record<RunControlVerb, ReadonlyArray<RunStatus>> = {
  pause: ["running", "awaiting_approval"],
  resume: ["paused"],
  approve: ["awaiting_approval"],
  /** cancel 对终态幂等：done / failed 已收尾、cancelled 重复取消，都原样回显不改写。 */
  cancel: ["idle", "running", "awaiting_approval", "paused"],
};

/** approve / resume 转入 running 后要清的审批停点（pause 不清——恢复后还要回到同一停点语义由引擎决定）。 */
const APPROVE_NEXT: Partial<ProductionRun> = { status: "running", awaitingStage: null };
const RESUME_NEXT: Partial<ProductionRun> = { status: "running" };

/** 各动词写回的 patch（查表替代 switch，verb 类型穷尽四动词）。 */
const CONTROL_PATCH: Record<RunControlVerb, Partial<ProductionRun>> = {
  approve: APPROVE_NEXT,
  cancel: { status: "cancelled", awaitingStage: null },
  pause: { status: "paused" },
  resume: RESUME_NEXT,
};

/**
 * 四动词的状态转移裁决（纯函数，tRPC `run.*` 与 MCP 控制工具共用同一处出处——
 * 两面写回与界面操纵台同一份 `production.run` 列，转移规则不允许各写一份漂移）。
 * @param verb 控制动词
 * @param current 当前 run 状态
 */
export function runControlDecision(
  verb: RunControlVerb,
  current: ProductionRun,
): RunControlDecision {
  if (!CONTROL_FROM[verb].includes(current.status)) {
    return { noop: true, run: current };
  }
  return { noop: false, next: preserveProgress(current, CONTROL_PATCH[verb]) };
}
