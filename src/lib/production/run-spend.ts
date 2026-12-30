/**
 * run 累计花费账本与循环内超限判定（FR-AG-06）。
 *
 * 纯函数口径：只吃任务行只读快照与用户单价，不碰数据库 / 时钟。实际用量来自
 * 任务行的执行耗时（claimedAt/createdAt → finishedAt），与 `costSummary` 共用
 * 同一份单价口径；本机未配置模型单价时按 GPU 秒记账，不编造金额。
 */
import { asRecord } from "~/lib/is-record";
import {
  costSummary,
  runWouldExceedCap,
  type CostTaskInput,
  type CostUnitPrices,
} from "./cost-ledger";

export type RunSpendUnit = "money" | "gpuSeconds";
/** run 的花费账本（落 `production.run` 的 `spend` 字段，随 run 持久化）。 */
export type RunSpend = {
  /** 累计实际合计（`unit` 单位）；缺单价没量到 = null，尚无任务 = 0。 */
  actualCost: number | null;
  apiCalls: number;
  /** 花费上限（`unit` 同单位）；null = 未设上限。 */
  cap: number | null;
  /** 开跑前预估合计（同单位）；null = 未预估。 */
  estimatedCost: number | null;
  gpuSeconds: number;
  /** 已完成计价的付费动作数（平均每动作成本用于下一动作预估）。 */
  paidActions: number;
  /** 用户配置的模型单价；缺项即没量到，不猜。 */
  prices: CostUnitPrices;
  /** 记账起点（ISO）；空串表示未开始记账。 */
  startedAt: string;
  unit: RunSpendUnit;
  unmeasured: Array<string>;
};

/** run 花费记账消费的任务行（只读快照）。 */
export type RunSpendTaskRow = {
  claimedAt?: Date | string | null;
  createdAt?: Date | string | null;
  finishedAt?: Date | string | null;
  id: string;
  status: string;
};

/** 付费动作 kind 白名单：只有这些动作前才做超限判定、结束后才累加实际用量。 */
const PAID_RUN_ACTIONS: ReadonlySet<string> = new Set([
  "generate_script",
  "review_script",
  "revise_script",
  "extract_characters",
  "review_characters",
  "redo_character",
  "render_character_refs",
  "render_character_three_views",
  "plan_storyboard",
  "review_storyboard",
  "render_images",
  "review_shots",
  "review_videos",
  "render_videos",
]);

export function isPaidRunAction(kind: string): boolean {
  return PAID_RUN_ACTIONS.has(kind);
}

function finitePositive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function toMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string" && value !== "") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 默认单位：配了任一模型单价 → money；否则按本机 GPU 秒记账。 */
export function resolveRunSpendUnit(
  prices: CostUnitPrices,
  requested?: RunSpendUnit,
): RunSpendUnit {
  if (requested === "money" || requested === "gpuSeconds") {
    return requested;
  }
  return finitePositive(prices.gpuPerSecond) !== null || finitePositive(prices.apiPerCall) !== null
    ? "money"
    : "gpuSeconds";
}

function normalizePrices(raw: unknown): CostUnitPrices {
  const rec = asRecord(raw);
  if (!rec) {
    return {};
  }
  const apiPerCall = finitePositive(rec["apiPerCall"]);
  const gpuPerSecond = finitePositive(rec["gpuPerSecond"]);
  return {
    ...(apiPerCall === null ? {} : { apiPerCall }),
    ...(gpuPerSecond === null ? {} : { gpuPerSecond }),
  };
}

export function createRunSpend(
  opts: {
    cap?: number | null;
    estimatedCost?: number | null;
    prices?: CostUnitPrices;
    startedAt?: string;
    unit?: RunSpendUnit;
  } = {},
): RunSpend {
  const prices = normalizePrices(opts.prices);
  return {
    actualCost: 0,
    apiCalls: 0,
    cap: finitePositive(opts.cap),
    estimatedCost: finiteNonNegative(opts.estimatedCost),
    gpuSeconds: 0,
    paidActions: 0,
    prices,
    startedAt: typeof opts.startedAt === "string" ? opts.startedAt : "",
    unmeasured: [],
    unit: resolveRunSpendUnit(prices, opts.unit),
  };
}

export function normalizeRunSpend(raw: unknown): RunSpend {
  const rec = asRecord(raw);
  if (!rec) {
    return createRunSpend();
  }
  const prices = normalizePrices(rec["prices"]);
  const requestedUnit =
    rec["unit"] === "money" || rec["unit"] === "gpuSeconds" ? rec["unit"] : undefined;
  const actualCost =
    rec["actualCost"] === null || rec["actualCost"] === undefined
      ? null
      : finiteNonNegative(rec["actualCost"]);
  return {
    actualCost,
    apiCalls: finiteNonNegative(rec["apiCalls"]) ?? 0,
    cap: finitePositive(rec["cap"]),
    estimatedCost: finiteNonNegative(rec["estimatedCost"]),
    gpuSeconds: finiteNonNegative(rec["gpuSeconds"]) ?? 0,
    paidActions: Math.floor(finiteNonNegative(rec["paidActions"]) ?? 0),
    prices,
    startedAt: typeof rec["startedAt"] === "string" ? rec["startedAt"] : "",
    unmeasured: Array.isArray(rec["unmeasured"])
      ? rec["unmeasured"].filter((item): item is string => typeof item === "string" && item !== "")
      : [],
    unit: resolveRunSpendUnit(prices, requestedUnit),
  };
}

function taskToCostInput(row: RunSpendTaskRow, startedMs: number | null): CostTaskInput | null {
  const finishedMs = toMs(row.finishedAt);
  if (finishedMs === null) {
    return null;
  }
  const createdMs = toMs(row.createdAt);
  if (startedMs !== null && createdMs !== null && createdMs < startedMs) {
    return null;
  }
  const startMs = toMs(row.claimedAt) ?? createdMs;
  const gpuSeconds = startMs === null ? 0 : Math.max(0, round2((finishedMs - startMs) / 1000));
  return {
    apiCalls: 1,
    failedRetry: row.status !== "SUCCEEDED",
    gpuSeconds,
    id: row.id,
  };
}

/** 按任务行刷新累计花费：幂等（每次从记账起点重算，不会重复计入同一任务）。 */
export function refreshRunSpend(
  spend: RunSpend,
  tasks: ReadonlyArray<RunSpendTaskRow>,
  opts: { actionCompleted?: boolean } = {},
): RunSpend {
  const startedMs = toMs(spend.startedAt);
  const inputs: Array<CostTaskInput> = [];
  for (const row of tasks) {
    const input = taskToCostInput(row, startedMs);
    if (input !== null) {
      inputs.push(input);
    }
  }
  const summary = costSummary(inputs, spend.prices);
  const paidActions = spend.paidActions + (opts.actionCompleted === true ? 1 : 0);
  if (spend.unit === "gpuSeconds") {
    return {
      ...spend,
      actualCost: round2(summary.gpuSeconds),
      apiCalls: summary.apiCalls,
      gpuSeconds: round2(summary.gpuSeconds),
      paidActions,
      unmeasured: [],
    };
  }
  const measured = summary.unmeasured.length === 0;
  return {
    ...spend,
    actualCost: measured ? round2((summary.gpuCost ?? 0) + (summary.apiCost ?? 0)) : null,
    apiCalls: summary.apiCalls,
    gpuSeconds: round2(summary.gpuSeconds),
    paidActions,
    unmeasured: summary.unmeasured,
  };
}

/** 下一付费动作的预估成本：有历史动作取平均每动作实际成本；首动作用开跑预估。 */
export function projectNextRunActionCost(spend: RunSpend): number | null {
  if (spend.actualCost === null) {
    return null;
  }
  if (spend.paidActions > 0) {
    return round2(spend.actualCost / spend.paidActions);
  }
  if (spend.estimatedCost !== null) {
    return spend.estimatedCost;
  }
  return 0;
}

/** 追加预算：在现有上限上增加；此前未设上限则从本次追加额起步。 */
export function appendRunBudget(spend: RunSpend, delta: number | null | undefined): RunSpend {
  const add = finitePositive(delta);
  if (add === null) {
    return spend;
  }
  return { ...spend, cap: round2((spend.cap ?? 0) + add) };
}

/** 下一个付费动作是否会超上限；会超时返回可读停点理由，否则 null。 */
export function runBudgetStopReason(spend: RunSpend, actionKind: string): string | null {
  if (!isPaidRunAction(actionKind) || spend.cap === null) {
    return null;
  }
  const projected = projectNextRunActionCost(spend);
  if (!runWouldExceedCap(spend.actualCost, projected, spend.cap)) {
    return null;
  }
  const unit = spend.unit === "money" ? "元" : "GPU 秒";
  return `预计超出花费上限：已用 ${spend.actualCost ?? "没量到"} ${unit}，下一动作预计 ${projected ?? "没量到"} ${unit}，上限 ${spend.cap} ${unit}；请追加预算或取消`;
}
