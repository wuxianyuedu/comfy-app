import type { ApprovalMode, ProductionRun, RunSource, RunStatus } from "./run-types";
import type { CostUnitPrices } from "./cost-ledger";
import { appendRunBudget, createRunSpend, resolveRunSpendUnit } from "./run-spend";
import { applyRunFilmOptions, type RunFilmOptionsInput } from "./run-film-options";
import { normalizeExecutionWindow, type ExecutionWindowInput } from "./render-farm";

/** 启动 / 重启自主执行的请求字段（tRPC run.start 与 MCP 复合工具共用）。 */
export type RunStartInput = RunFilmOptionsInput & {
  approvalMode?: ApprovalMode;
  autoReview?: boolean;
  /** 花费上限（按 spend.unit 同单位）；缺省沿用当前 run 的上限。 */
  budgetCap?: number | null;
  /** 计价单位：money = 按模型单价折算；gpuSeconds = 本机 GPU 秒；缺省按单价推断。 */
  budgetUnit?: "money" | "gpuSeconds";
  /** 低清草稿 → 批准 → 高清正式档；缺省沿用当前 run。 */
  draftFirst?: boolean;
  /** 启动前把项目挂到这一集（episode.id）；只写归属，不进入 run 状态。 */
  episodeId?: string;
  /** 开跑前预估合计（同单位）；供首个付费动作做超限判定。 */
  estimatedCost?: number | null;
  /** 夜间批量执行窗口；null = 清空窗口限制；缺省沿用当前 run。 */
  executionWindow?: ExecutionWindowInput | null;
  goal?: string;
  imageWorkflowId?: string;
  /** 启动时选定的 Skill 策略 slug（阶段提示词 / 负向词 / 阈值 / 张数由 skill 决定）。 */
  skillSlug?: string;
  source?: RunSource;
  /** 模型单价（缺项 = 没量到，不猜）。 */
  unitPrices?: CostUnitPrices;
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
    storyboardPassedRev: current.storyboardPassedRev,
    storyboardReviewedRev: current.storyboardReviewedRev,
    storyboardScriptDigest: current.storyboardScriptDigest,
    filmStartedAt: current.filmStartedAt,
    videoReviewedRev: patch.videoReviewedRev ?? current.videoReviewedRev,
    videoQcAcceptedRev: patch.videoQcAcceptedRev ?? current.videoQcAcceptedRev,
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

function buildStartSpend(current: ProductionRun, input: RunStartInput) {
  const prices = input.unitPrices ?? current.spend.prices;
  const baseSpend = createRunSpend({
    cap: input.budgetCap === undefined ? current.spend.cap : input.budgetCap,
    estimatedCost:
      input.estimatedCost === undefined ? current.spend.estimatedCost : input.estimatedCost,
    prices,
    startedAt: current.spend.startedAt || new Date().toISOString(),
    unit: input.budgetUnit ?? current.spend.unit,
  });
  return {
    ...baseSpend,
    actualCost: current.spend.actualCost,
    apiCalls: current.spend.apiCalls,
    gpuSeconds: current.spend.gpuSeconds,
    paidActions: current.spend.paidActions,
    unit: resolveRunSpendUnit(prices, input.budgetUnit ?? current.spend.unit),
  };
}

/** 启动裁决：清审批停点与错误、状态置 running，保留引擎进度字段。 */
export function runStartDecision(
  current: ProductionRun,
  input: RunStartInput,
  defaultSource: RunSource = "ui",
): { next: ProductionRun; noop: false } {
  const draftFirst = input.draftFirst ?? current.draftFirst;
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
      awaitingReason: "",
      clipDecisions: {},
      composeApproved: false,
      draftFirst,
      draftApproved: false,
      draftShotRev: {},
      videoReviewedRev: {},
      videoQcAcceptedRev: {},
      executionWindow:
        input.executionWindow === undefined
          ? current.executionWindow
          : normalizeExecutionWindow(input.executionWindow),
      farmSummary: null,
      spend: buildStartSpend(current, input),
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
const APPROVE_NEXT: Partial<ProductionRun> = {
  status: "running",
  awaitingStage: null,
  awaitingReason: "",
};
const RESUME_NEXT: Partial<ProductionRun> = { status: "running", awaitingReason: "" };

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
 * `approve` 可带 `appendBudget`：预算超限停点上追加预算额度；停在合成前（stage=render）
 * 时同时把 `composeApproved` 置位，作为独立停点的放行凭据。
 * @param verb 控制动词
 * @param current 当前 run 状态
 * @param opts 附加参数（追加预算）
 */
export function runControlDecision(
  verb: RunControlVerb,
  current: ProductionRun,
  opts: { appendBudget?: number | undefined } = {},
): RunControlDecision {
  if (!CONTROL_FROM[verb].includes(current.status)) {
    return { noop: true, run: current };
  }
  const patch: Partial<ProductionRun> = { ...CONTROL_PATCH[verb] };
  if (verb === "approve") {
    if (current.awaitingStage === "render") {
      patch.composeApproved = true;
    }
    if (current.awaitingStage === "video") {
      /* 视频质检未通过 / 未量到的停点：人工 approve 视为按当前已评 rev 放行。 */
      patch.videoQcAcceptedRev = { ...current.videoReviewedRev };
    }
    if (current.draftFirst && current.awaitingStage === "shots" && !current.draftApproved) {
      patch.draftApproved = true;
    }
    if (opts.appendBudget !== undefined) {
      patch.spend = appendRunBudget(current.spend, opts.appendBudget);
    }
  }
  return { noop: false, next: preserveProgress(current, patch) };
}
