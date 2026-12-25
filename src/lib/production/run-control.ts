import type { ApprovalMode, ProductionRun, RunSource, RunStatus } from "./run-types";
import { applyRunFilmOptions, type RunFilmOptionsInput } from "./run-film-options";

/** 启动 / 重启自主执行的请求字段（tRPC run.start 与 MCP 复合工具共用）。 */
export type RunStartInput = RunFilmOptionsInput & {
  approvalMode?: ApprovalMode;
  autoReview?: boolean;
  /** 启动前把项目挂到这一集（episode.id）；只写归属，不进入 run 状态。 */
  episodeId?: string;
  goal?: string;
  imageWorkflowId?: string;
  source?: RunSource;
  videoWorkflowId?: string;
};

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
    repromptedShotIds: current.repromptedShotIds,
    unreviewedShotIds: current.unreviewedShotIds,
    reviewedCharacterRev: current.reviewedCharacterRev,
    failedCharacterReviewRev: current.failedCharacterReviewRev,
    characterReviewAttempts: current.characterReviewAttempts,
    failedPortraitReviewRev: current.failedPortraitReviewRev,
    portraitReviewAttempts: current.portraitReviewAttempts,
    failedThreeViewReviewRev: current.failedThreeViewReviewRev,
    threeViewReviewAttempts: current.threeViewReviewAttempts,
    unreviewedCharacterIds: current.unreviewedCharacterIds,
    scriptReviewDigest: current.scriptReviewDigest,
    scriptReviewAttempts: current.scriptReviewAttempts,
    scriptRevisionPending: current.scriptRevisionPending,
    storyboardScriptDigest: current.storyboardScriptDigest,
    filmStartedAt: current.filmStartedAt,
    currentStep: patch.currentStep ?? null,
    updatedAt: new Date().toISOString(),
  };
}

/** 生成一次新的 run 标识（纯 JS，浏览器/Node 都可用）。 */
function newRunId(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c && typeof c.randomUUID === "function") {
    return `run_${c.randomUUID()}`;
  }
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** 启动裁决：清审批停点与错误、状态置 running，保留引擎进度字段。 */
export function runStartDecision(
  current: ProductionRun,
  input: RunStartInput,
  defaultSource: RunSource = "ui",
): { next: ProductionRun; noop: false } {
  return {
    noop: false,
    next: preserveProgress(current, {
      ...applyRunFilmOptions(current, input),
      status: "running",
      runId: newRunId(),
      approvalMode: input.approvalMode ?? current.approvalMode,
      goal: input.goal ?? current.goal,
      imageWorkflowId: input.imageWorkflowId ?? current.imageWorkflowId,
      videoWorkflowId: input.videoWorkflowId ?? current.videoWorkflowId,
      autoReview: input.autoReview ?? current.autoReview,
      source: input.source ?? current.source ?? defaultSource,
      awaitingStage: null,
      error: null,
      /* 显式重新启动 run：每镜重试预算清零，修好配置后已用满 / 前置条件失败的镜头能再续跑。 */
      videoAttempts: {},
    }),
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
