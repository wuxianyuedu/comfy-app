// ProductionRun 的默认值与未知 JSON 归一：从 run-types 拆出（守住文件长度目标值）。
// 读取侧只做宽容回落，不抛错；写侧（runStartDecision）只管把本次入参叠上去。
import { asRecord } from "~/lib/is-record";
import { normalizeClipDecisions, type ClipDecisionState } from "~/lib/film/clip-approval";
import { isProductionStage, type ProductionStage } from "~/lib/production/progress";
import { parseRunActiveFields, parseRevMap } from "./run-current-step";
import type { RunCurrentStep, RunLiveActivity, RunSource } from "./run-current-step";
import { normalizeRunSpend, type RunSpend } from "./run-spend";
import { normalizeExecutionWindow, type ExecutionWindow } from "./render-farm";
import { normalizeRunFarmSummary, type RunFarmSummary } from "./render-farm-cost";
import {
  DEFAULT_RUN_FILM_OPTIONS,
  normalizeRunFilmOptions,
  type RunFilmOptions,
} from "./run-film-options";
import type { RunStep, RunStatus } from "./run-types-parts";

/** 点头粒度词表：导出给 zod 等校验派生，类型与判据不再各写一份。 */
export const APPROVAL_MODES = ["auto", "stage", "shot"] as const;
/** 点头粒度：全自动 / 每阶段确认 / 逐镜确认。默认 `stage`。 */
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export type ProductionRun = RunFilmOptions & {
  approvalMode: ApprovalMode;
  /**
   * 自动评审（Phase 8 · P8-1c）：生图后逐镜 AI 评审，不合格自动抽卡重生成（换种子），有界重试。
   * 默认 false（不改既有 run 行为）；由 `run.start` 带入。
   */
  autoReview: boolean;
  /** 停在审批停点的可读原因（预算超限 / 片段待审批 / 合成前确认）；空串 = 无额外原因。 */
  awaitingReason: string;
  /** status=awaiting_approval 时，在等哪个阶段被确认。 */
  awaitingStage: ProductionStage | null;
  /** 角色定妆照步骤是否已尝试过（成功 / 失败都置位，避免失败时无限重出）。 */
  characterRefsDone?: boolean;
  /** 每个角色已被自动文本评审返工（redo_character）的次数；有界收敛。 */
  characterReviewAttempts: Record<string, number>;
  /** 角色三视图步骤是否已尝试过（成功 / 失败都置位，避免失败时无限重出）。 */
  characterThreeViewsDone?: boolean;
  /** 片段级审批决定（key = 统一镜头 id 或成片镜头 id）；历史 run 缺省为空表。 */
  clipDecisions: Record<string, ClipDecisionState>;
  /** 合成前独立停点是否已确认（非自动档下全部片段通过后仍需一次确认）。 */
  composeApproved: boolean;
  /** 当前正在执行的动作（running 时有值）；界面据此展示「AI 正在做什么」。 */
  currentStep: RunCurrentStep | null;
  /** 低清 → 高清两档 run：草稿档已出完并停在审批停点时，用户 approve 后置 true。 */
  draftApproved: boolean;
  /** 是否启用「先低清草稿、批准后只对通过镜头出正式档」。 */
  draftFirst: boolean;
  /** 每个镜头「草稿档已出到哪一版 rev」的快照；与正式档 processedShotRev 分开。 */
  draftShotRev: Record<string, number>;
  error: string | null;
  /** 夜间批量 / 执行窗口；null = 不受窗口限制。 */
  executionWindow: ExecutionWindow | null;
  /** 文本评审未通过的角色（id → rev 快照）；rev 变新后失效。 */
  failedCharacterReviewRev: Record<string, number>;
  /** 定妆照评审未通过的角色（id → rev 快照）；重出定妆照后清。 */
  failedPortraitReviewRev: Record<string, number>;
  /** 三视图评审未通过的角色（id → rev 快照）；重出三视图后清。 */
  failedThreeViewReviewRev: Record<string, number>;
  /** Render Farm 成本估算摘要（按节点实测速率标定）；无在线节点时 null。 */
  farmSummary: RunFarmSummary | null;
  /** 已触发出片的时间戳（非空=已 kick render，引擎下一步只等 rendered、不重复起）。 */
  filmStartedAt: string;
  /** 用户的一句话目标 / 意图（可选，供模型规划参考）。 */
  goal: string;
  /** 逐镜生图 / 出片用的工作流库工作流 id（本地链路唯一来源，由 start 带入、存进 run）。 */
  imageWorkflowId: string;
  /** 分阶段工具的轻量活性上报（不改 status）；与引擎 currentStep 互补。 */
  liveActivity: RunLiveActivity | null;
  /** 执行日志（引擎每步追加，有界；见 appendRunStep）。 */
  log: Array<RunStep>;
  /** 每个角色定妆照评审重出次数；有界收敛。 */
  portraitReviewAttempts: Record<string, number>;
  /**
   * 每个镜头「上次被本 run 处理完时」的 rev 快照。当前镜头 rev > 快照值 → 用户在之后改过
   * （换图 / 改提示词 / 退回），规划器据此把该镜重新纳入待办——这是「基于改动续跑」的判据。
   */
  processedShotRev: Record<string, number>;
  /** 已对哪些镜头走过一次自动 reprompt（改写提示词后重出）；避免返工死循环。 */
  repromptedShotIds: Array<string>;
  /** 每个镜头已被自动抽卡重出的次数；达 `REVIEW_MAX_RETRY` 后先走一次 reprompt，再不过转人工。 */
  reviewAttempts: Record<string, number>;
  /** 每个角色「上次被本 run 文本评审通过」时的 rev 快照；rev 变新 → 待（再）评审。 */
  reviewedCharacterRev: Record<string, number>;
  /** 每个镜头「上次被本 run 评审通过并定稿」时的 rev 快照。当前 rev > 快照 → 该镜需（再）评审。 */
  reviewedShotRev: Record<string, number>;
  /** 本次 run 的稳定标识（FR-TM-04）：AI 变更单与审计流水用 runId 关联到具体哪次执行。 */
  runId: string;
  /** 已完成的剧本评审轮数（与镜头 `reviewAttempts` 同口径：达上限保留、停止返工）。 */
  scriptReviewAttempts: number;
  /**
   * 剧本质量闭环（FR-QA-07 ④）：上次剧本评审收口时的剧本指纹
   * （`scriptDigestOf`）。与当前剧本指纹不等 → 剧本变过（AI 改写 / 人手改）→ 待（再）评审；
   * 相等 → 剧本质量节点已收口。空串 = 还没评过。
   */
  scriptReviewDigest: string;
  /** 评审提出改写、尚未改写 → true；规划器先出 `revise_script`，改完剧本变 → 回到待评审。 */
  scriptRevisionPending: boolean;
  /** 跳过角色定妆照步骤：只到角色文本，继续分镜。 */
  skipCharacterRefs?: boolean;
  /** 触发来源（ui/cli/mcp）；界面据此标注「谁在操作」。 */
  source: RunSource | null;
  /** run 累计花费账本（FR-AG-06）：任务耗时归集 + 上限判定 + 追加预算。 */
  spend: RunSpend;
  /** 当前阶段游标（与 progress.stage 同源，run 期间由引擎推进）。 */
  stage: ProductionStage;
  status: RunStatus;
  /**
   * 分镜文本评审通过（pass=true）的镜头 rev 快照：出图后 `review_shots` 可据此跳过重复文本评审，
   * 只做视觉评审；改写过的提示词不记在这里，出图后仍会复评新提示词的文本质量。
   */
  storyboardPassedRev: Record<string, number>;
  /**
   * 出图前文本评审已收口的镜头 rev 快照（通过或已按意见改写提示词）：rev 变大则重新纳入
   * `review_storyboard`，避免在生图前反复评审同一版提示词。
   */
  storyboardReviewedRev: Record<string, number>;
  /**
   * 分镜联动：上次规划分镜时的剧本指纹。与当前不等 → 剧本在分镜之后变过
   * （AI 改写定稿 / 人手改）→ 重排分镜，让下游真的吃到新剧本（仅 autoReview 生效）。
   */
  storyboardScriptDigest: string;
  /** 每个角色三视图评审重出次数；有界收敛。 */
  threeViewReviewAttempts: Record<string, number>;
  /** 自动评审未通过或返工耗尽后，停在人工停点的角色 id。 */
  unreviewedCharacterIds: Array<string>;
  /** 评审未得出结论（文本 / 视觉评审失败）或自动返工耗尽后，停在人工停点的镜头 id。 */
  unreviewedShotIds: Array<string>;
  updatedAt: string;
  /** 每个镜头已用掉的视频生成尝试次数（含首次提交）；值 ≥3 不再自动重试。 */
  videoAttempts: Record<string, number>;
  /** 逐镜视频全部就绪的时间（非空=规划器可以进入成片合成阶段）。 */
  videoDoneAt: string;
  /** 逐镜视频阶段已建的影片 id（非空=视频在跑/已就绪，成片阶段只等合成）。 */
  videoFilmId: string;
  /** 人工放行视频质检（approve 停在 video 的质检闸）时的 rev 快照；重出后 rev 变新即失效。 */
  videoQcAcceptedRev: Record<string, number>;
  /** 每个镜头「视频质检已按当前 rev 完成」的快照（成功或失败读数都算完成）。 */
  videoReviewedRev: Record<string, number>;
  /** 每个镜头「视频已按当前 rev 生成」的快照；rev 变大 → 该镜需重出视频。 */
  videoShotRev: Record<string, number>;
  /** 逐镜视频认领时间（非空=本 run 已 kick 过视频，避免重复起管线）。 */
  videoStartedAt: string;
  videoWorkflowId: string;
};

const RUN_STATUSES: ReadonlyArray<RunStatus> = [
  "idle",
  "running",
  "awaiting_approval",
  "paused",
  "done",
  "failed",
  "cancelled",
];
const RUN_STATUS_SET = new Set<string>(RUN_STATUSES);
const APPROVAL_MODE_SET = new Set<string>(APPROVAL_MODES);

/** 外部 JSON → run 生命周期状态；不是已知取值 → false。 */
function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && RUN_STATUS_SET.has(value);
}
/** 外部 JSON → 点头粒度；不是已知取值 → false。 */
function isApprovalMode(value: unknown): value is ApprovalMode {
  return typeof value === "string" && APPROVAL_MODE_SET.has(value);
}

/** 外部 JSON 字符串字段的宽容读法：类型不符回落给定默认。 */
function stringOr(raw: unknown, fallback = ""): string {
  return typeof raw === "string" ? raw : fallback;
}

/** 外部 JSON → 执行日志（只保留带字符串 ts 的条目，缺字段回落默认）。 */
function parseRunLog(raw: unknown): Array<RunStep> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const steps: Array<RunStep> = [];
  for (const step of raw) {
    const rec = asRecord(step);
    if (!rec || typeof rec["ts"] !== "string") {
      continue;
    }
    steps.push({
      ts: rec["ts"],
      kind: stringOr(rec["kind"], "info"),
      ok: rec["ok"] !== false,
      detail: stringOr(rec["detail"]),
    });
  }
  return steps;
}

/** 外部 JSON → 去重字符串列表；非法值回落空数组。 */
function parseStringList(raw: unknown): Array<string> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && item.trim() !== "") {
      out.add(item);
    }
  }
  return [...out];
}

/** 外部 JSON → 非负整数计数；非法值回落 0。 */
function parseNonNegativeInt(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return 0;
  }
  return Math.floor(raw);
}

export const DEFAULT_PRODUCTION_RUN: ProductionRun = {
  ...DEFAULT_RUN_FILM_OPTIONS,
  status: "idle",
  approvalMode: "stage",
  runId: "",
  stage: "script",
  goal: "",
  awaitingStage: null,
  awaitingReason: "",
  clipDecisions: {},
  composeApproved: false,
  draftApproved: false,
  draftFirst: false,
  draftShotRev: {},
  executionWindow: null,
  farmSummary: null,
  spend: normalizeRunSpend(null),
  imageWorkflowId: "",
  videoWorkflowId: "",
  filmStartedAt: "",
  videoFilmId: "",
  videoStartedAt: "",
  videoDoneAt: "",
  videoAttempts: {},
  videoShotRev: {},
  videoReviewedRev: {},
  videoQcAcceptedRev: {},
  processedShotRev: {},
  autoReview: false,
  characterRefsDone: false,
  characterReviewAttempts: {},
  characterThreeViewsDone: false,
  failedCharacterReviewRev: {},
  failedPortraitReviewRev: {},
  failedThreeViewReviewRev: {},
  skipCharacterRefs: false,
  reviewedCharacterRev: {},
  reviewedShotRev: {},
  reviewAttempts: {},
  repromptedShotIds: [],
  threeViewReviewAttempts: {},
  unreviewedCharacterIds: [],
  unreviewedShotIds: [],
  scriptReviewDigest: "",
  scriptReviewAttempts: 0,
  scriptRevisionPending: false,
  storyboardPassedRev: {},
  storyboardReviewedRev: {},
  storyboardScriptDigest: "",
  liveActivity: null,
  log: [],
  portraitReviewAttempts: {},
  currentStep: null,
  source: null,
  error: null,
  updatedAt: "",
};

/** 未知值（production.run 列）→ 规范化 ProductionRun；非法/缺字段回落默认，不抛。 */
export function normalizeProductionRun(raw: unknown): ProductionRun {
  const obj = asRecord(raw);
  if (!obj) {
    return { ...DEFAULT_PRODUCTION_RUN };
  }
  const status = isRunStatus(obj["status"]) ? obj["status"] : "idle";
  const approvalMode = isApprovalMode(obj["approvalMode"]) ? obj["approvalMode"] : "stage";
  const { currentStep, liveActivity, source } = parseRunActiveFields(obj, status);
  return {
    ...normalizeRunFilmOptions(obj),
    status,
    approvalMode,
    runId: stringOr(obj["runId"]),
    stage: isProductionStage(obj["stage"]) ? obj["stage"] : "script",
    goal: stringOr(obj["goal"]),
    awaitingStage: isProductionStage(obj["awaitingStage"]) ? obj["awaitingStage"] : null,
    awaitingReason: stringOr(obj["awaitingReason"]),
    clipDecisions: normalizeClipDecisions(obj["clipDecisions"]),
    composeApproved: obj["composeApproved"] === true,
    draftApproved: obj["draftApproved"] === true,
    draftFirst: obj["draftFirst"] === true,
    draftShotRev: parseRevMap(obj["draftShotRev"]),
    executionWindow: normalizeExecutionWindow(obj["executionWindow"]),
    farmSummary: normalizeRunFarmSummary(obj["farmSummary"]),
    spend: normalizeRunSpend(obj["spend"]),
    imageWorkflowId: stringOr(obj["imageWorkflowId"]),
    videoWorkflowId: stringOr(obj["videoWorkflowId"]),
    filmStartedAt: stringOr(obj["filmStartedAt"]),
    videoFilmId: stringOr(obj["videoFilmId"]),
    videoStartedAt: stringOr(obj["videoStartedAt"]),
    videoDoneAt: stringOr(obj["videoDoneAt"]),
    videoAttempts: parseRevMap(obj["videoAttempts"]),
    videoShotRev: parseRevMap(obj["videoShotRev"]),
    videoReviewedRev: parseRevMap(obj["videoReviewedRev"]),
    videoQcAcceptedRev: parseRevMap(obj["videoQcAcceptedRev"]),
    processedShotRev: parseRevMap(obj["processedShotRev"]),
    autoReview: obj["autoReview"] === true,
    characterRefsDone: obj["characterRefsDone"] === true,
    characterReviewAttempts: parseRevMap(obj["characterReviewAttempts"]),
    characterThreeViewsDone: obj["characterThreeViewsDone"] === true,
    skipCharacterRefs: obj["skipCharacterRefs"] === true,
    reviewedCharacterRev: parseRevMap(obj["reviewedCharacterRev"]),
    reviewedShotRev: parseRevMap(obj["reviewedShotRev"]),
    reviewAttempts: parseRevMap(obj["reviewAttempts"]),
    repromptedShotIds: parseStringList(obj["repromptedShotIds"]),
    threeViewReviewAttempts: parseRevMap(obj["threeViewReviewAttempts"]),
    unreviewedCharacterIds: parseStringList(obj["unreviewedCharacterIds"]),
    unreviewedShotIds: parseStringList(obj["unreviewedShotIds"]),
    scriptReviewDigest: stringOr(obj["scriptReviewDigest"]),
    scriptReviewAttempts: parseNonNegativeInt(obj["scriptReviewAttempts"]),
    scriptRevisionPending: obj["scriptRevisionPending"] === true,
    storyboardPassedRev: parseRevMap(obj["storyboardPassedRev"]),
    storyboardReviewedRev: parseRevMap(obj["storyboardReviewedRev"]),
    storyboardScriptDigest: stringOr(obj["storyboardScriptDigest"]),
    liveActivity,
    log: parseRunLog(obj["log"]),
    failedCharacterReviewRev: parseRevMap(obj["failedCharacterReviewRev"]),
    failedPortraitReviewRev: parseRevMap(obj["failedPortraitReviewRev"]),
    failedThreeViewReviewRev: parseRevMap(obj["failedThreeViewReviewRev"]),
    portraitReviewAttempts: parseRevMap(obj["portraitReviewAttempts"]),
    currentStep,
    source,
    error: typeof obj["error"] === "string" ? obj["error"] : null,
    updatedAt: stringOr(obj["updatedAt"]),
  };
}
