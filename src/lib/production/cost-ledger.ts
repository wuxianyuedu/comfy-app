/**
 * 成本台账最小数据集（ISSUE #5515 / G-COST / #5486）：归集 + 预算告警纯函数。
 *
 *   ① `costSummary`：按任务读数汇总 GPU 时长、API 调用费、失败重跑成本；单价可配置，
 *      缺单价时该档落 `null`（没量到），不猜、不阻断；
 *   ② `budgetAlerts`：预算阈值超限给可读告警（告警不阻断生产）。
 *
 * 纯函数口径：只吃任务只读快照与用户配置单价，吐汇总与告警；评测面板 / A-B 对比 / JSON-CSV
 * 导出由后续切片接既有任务读数出口。
 */
/** 成本台账消费的任务形状（从既有 taskId / 参数快照归一）。 */
export type CostTaskInput = {
  /** API 调用次数；缺省 0。 */
  apiCalls?: number;
  /** 是否失败重跑（失败代价单独归集）。 */
  failedRetry?: boolean;
  /** GPU 时长（秒）；缺省 0。 */
  gpuSeconds?: number;
  /** 任务 id。 */
  id: string;
};

/** 用户配置单价；缺项即「没量到」，不猜。 */
export type CostUnitPrices = {
  apiPerCall?: number | undefined;
  gpuPerSecond?: number | undefined;
};

export type CostSummary = {
  apiCalls: number;
  /** API 调用费；缺单价 = null（没量到）。 */
  apiCost: number | null;
  /** 失败重跑任务的已计价成本；没单价 = null。 */
  failedRetryCost: number | null;
  /** GPU 调用费；缺单价 = null（没量到）。 */
  gpuCost: number | null;
  gpuSeconds: number;
  /** 没量到的项（可读原因），供面板显示「没量到」而非通过。 */
  unmeasured: Array<string>;
};

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * 计价内核（ISSUE #6265）：GPU 秒 + API 次数 → 已计价费用 + 没量到的项。
 * `costSummary`（事后归集）与 `estimateRunCost`（事前预估）**共用这一份**，
 * 保证「预估说 X 元、账单也是同一把尺」（§12.18 一处定义，不写第二份单价口径）。
 */
function priceCounts(
  gpuSeconds: number,
  apiCalls: number,
  prices: CostUnitPrices,
): { apiCost: number | null; gpuCost: number | null; unmeasured: Array<string> } {
  const gpuRate = finite(prices.gpuPerSecond);
  const apiRate = finite(prices.apiPerCall);
  const gpuCost = gpuRate > 0 ? Math.round(gpuSeconds * gpuRate * 100) / 100 : null;
  const apiCost = apiRate > 0 ? Math.round(apiCalls * apiRate * 100) / 100 : null;
  const unmeasured: Array<string> = [];
  if (gpuCost === null) {
    unmeasured.push("GPU 单价");
  }
  if (apiCost === null) {
    unmeasured.push("API 单价");
  }
  return { apiCost, gpuCost, unmeasured };
}

/** 成本归集：GPU 时长 / 调用次数直接累加；费用只有在单价配置齐时才计价，否则落 null + 没量到。 */
export function costSummary(
  tasks: ReadonlyArray<CostTaskInput>,
  prices: CostUnitPrices,
): CostSummary {
  let apiCalls = 0;
  let gpuSeconds = 0;
  let retryGpuSeconds = 0;
  let retryApiCalls = 0;
  for (const task of tasks) {
    const calls = finite(task.apiCalls);
    const seconds = finite(task.gpuSeconds);
    apiCalls += calls;
    gpuSeconds += seconds;
    if (task.failedRetry === true) {
      retryApiCalls += calls;
      retryGpuSeconds += seconds;
    }
  }
  const { apiCost, gpuCost, unmeasured } = priceCounts(gpuSeconds, apiCalls, prices);
  const gpuRate = finite(prices.gpuPerSecond);
  const apiRate = finite(prices.apiPerCall);
  const retryCost =
    gpuRate > 0 || apiRate > 0
      ? Math.round((retryGpuSeconds * gpuRate + retryApiCalls * apiRate) * 100) / 100
      : null;
  return { apiCalls, apiCost, failedRetryCost: retryCost, gpuCost, gpuSeconds, unmeasured };
}

/**
 * 事前预估的输入：一次自主成片 run 的**投影计数**（不是已发生的任务）。
 * 计数怎么来由调用方算（镜头数 × 每次生成 × gacha/reprompt 上界），本层只负责按同一把尺计价。
 */
export type RunEstimateInput = {
  /** 预计 API 调用次数（远端生图 / 生视频 / LLM）。 */
  apiCalls: number;
  /** 预计 GPU 秒（本机 ComfyUI 出图 / 出视频）。 */
  gpuSeconds: number;
  /** 只跑本机 GPU（无远端按次计费）：费用如实落 null + `localOnly`，不冒充 0 元 的远端价。 */
  localOnly?: boolean;
};

export type RunEstimate = CostSummary & {
  /** 本机 GPU 档：true 时按次费用无意义（不显示成 0 元 远端价，而是「本机 GPU，无按次成本」）。 */
  localOnly: boolean;
};

/**
 * 执行前预估（ISSUE #6265）：把「这一集大概要跑多少次生成」按与事后归集**同一把尺**折成费用。
 * 只读、不写库、不起生成。本机 GPU 档（`localOnly`）不编造远端价——费用落 null，界面显示
 * 「本机 GPU，无按次成本」，与「缺单价没量到」区分开。
 */
export function estimateRunCost(input: RunEstimateInput, prices: CostUnitPrices): RunEstimate {
  const apiCalls = finite(input.apiCalls);
  const gpuSeconds = finite(input.gpuSeconds);
  if (input.localOnly === true) {
    return {
      apiCalls,
      apiCost: null,
      failedRetryCost: null,
      gpuCost: null,
      gpuSeconds,
      localOnly: true,
      unmeasured: ["本机 GPU（无按次成本）"],
    };
  }
  const { apiCost, gpuCost, unmeasured } = priceCounts(gpuSeconds, apiCalls, prices);
  return {
    apiCalls,
    apiCost,
    failedRetryCost: null,
    gpuCost,
    gpuSeconds,
    localOnly: false,
    unmeasured,
  };
}

/** 已花 + 预计再花是否将超上限（ISSUE #6265）：run 跑到「将超限」那一步前该停并给审批。 */
export function runWouldExceedCap(
  spentSoFar: number | null,
  projectedStepCost: number | null,
  cap: number | null | undefined,
): boolean {
  if (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0) {
    return false;
  }
  // 任一费用没量到 ⇒ 不冒充「会超」也不冒充「不会超」，保守放行由调用方按「没量到」提示。
  if (spentSoFar === null || projectedStepCost === null) {
    return false;
  }
  const spent = finite(spentSoFar);
  const projected = Math.max(projectedStepCost, 0);
  return spent + projected > cap;
}

/** 预算告警：已计价总成本超过阈值时给可读告警；缺预算 / 单价没量到时不冒充「没超」。 */
export function budgetAlerts(
  summary: CostSummary,
  budget: number | null | undefined,
): Array<string> {
  if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) {
    return [];
  }
  if (summary.unmeasured.length > 0) {
    return [`预算 ${budget} 无法核算：${summary.unmeasured.join(" / ")} 缺单价（没量到）`];
  }
  const total = Math.round(((summary.gpuCost ?? 0) + (summary.apiCost ?? 0)) * 100) / 100;
  return total > budget ? [`已计价成本 ${total} 超过预算 ${budget}（告警不阻断生产）`] : [];
}
