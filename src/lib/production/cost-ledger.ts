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
  apiPerCall?: number;
  gpuPerSecond?: number;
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
  const unmeasured: Array<string> = [];
  const gpuRate = finite(prices.gpuPerSecond);
  const apiRate = finite(prices.apiPerCall);
  const gpuCost = gpuRate > 0 ? Math.round(gpuSeconds * gpuRate * 100) / 100 : null;
  const apiCost = apiRate > 0 ? Math.round(apiCalls * apiRate * 100) / 100 : null;
  const retryCost =
    gpuRate > 0 || apiRate > 0
      ? Math.round(
          (retryGpuSeconds * Math.max(gpuRate, 0) + retryApiCalls * Math.max(apiRate, 0)) * 100,
        ) / 100
      : null;
  if (gpuCost === null) {
    unmeasured.push("GPU 单价");
  }
  if (apiCost === null) {
    unmeasured.push("API 单价");
  }
  return { apiCalls, apiCost, failedRetryCost: retryCost, gpuCost, gpuSeconds, unmeasured };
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
