/**
 * Render Farm 成本估算（`render-farm.ts` 的纯函数续篇，守住单文件行数）：
 * 按在线节点实测速率标定，再调用 `cost-ledger.ts` 的 `estimateRunCost` 同一把尺计价。
 */
import { asRecord } from "~/lib/is-record";
import { estimateRunCost, type CostUnitPrices, type RunEstimate } from "./cost-ledger";
import { normalizeRenderNodeRates, type RenderNodeRates } from "./render-farm";

/** 成本估算输入：生成次数 + 单价 + 在线节点实测速率。 */
export type FarmCostInput = {
  fallbackRates?: RenderNodeRates;
  imageGenerations: number;
  localOnly?: boolean;
  nodes?: ReadonlyArray<{ online?: boolean; rates?: unknown }>;
  prices: CostUnitPrices;
  videoGenerations: number;
};

export type CalibratedFarmRates = {
  apiCallsPerGeneration: number;
  gpuSecondsPerImage: number;
  gpuSecondsPerVideo: number;
  missing: Array<string>;
  nodeCount: number;
};

export type FarmCostEstimate = RunEstimate & {
  calibratedRates: CalibratedFarmRates;
};

/** 写入 run 摘要的 farm 读数（`ProductionRun.farmSummary`）。 */
export type RunFarmSummary = {
  calibratedRates: CalibratedFarmRates;
  estimatedApiCalls: number;
  estimatedCost: number | null;
  estimatedGpuSeconds: number;
  localOnly: boolean;
  unmeasured: Array<string>;
};

function finiteNonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function readStringArray(value: unknown): Array<string> {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: Array<string> = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") {
      out.push(item);
    }
  }
  return out;
}

function averageRate(
  nodes: ReadonlyArray<{ online?: boolean; rates?: unknown }>,
  pick: (rates: RenderNodeRates) => number | undefined,
): { count: number; value: number | undefined } {
  let sum = 0;
  let count = 0;
  for (const node of nodes) {
    if (node.online === false) {
      continue;
    }
    const value = pick(normalizeRenderNodeRates(node.rates));
    if (value !== undefined) {
      sum += value;
      count += 1;
    }
  }
  return { count, value: count === 0 ? undefined : sum / count };
}

/** 按在线节点实测速率取平均；缺项回落 fallback 或记入 missing。 */
export function calibrateFarmRates(
  nodes: ReadonlyArray<{ online?: boolean; rates?: unknown }>,
  fallback: RenderNodeRates = {},
): CalibratedFarmRates {
  const api = averageRate(nodes, (rates) => rates.apiCallsPerGeneration);
  const image = averageRate(nodes, (rates) => rates.gpuSecondsPerImage);
  const video = averageRate(nodes, (rates) => rates.gpuSecondsPerVideo);
  const missing: Array<string> = [];
  const apiValue = api.value ?? fallback.apiCallsPerGeneration;
  if (apiValue === undefined) {
    missing.push("apiCallsPerGeneration");
  }
  const imageValue = image.value ?? fallback.gpuSecondsPerImage;
  if (imageValue === undefined) {
    missing.push("gpuSecondsPerImage");
  }
  const videoValue = video.value ?? fallback.gpuSecondsPerVideo;
  if (videoValue === undefined) {
    missing.push("gpuSecondsPerVideo");
  }
  return {
    apiCallsPerGeneration: apiValue ?? 0,
    gpuSecondsPerImage: imageValue ?? 0,
    gpuSecondsPerVideo: videoValue ?? 0,
    missing,
    nodeCount: nodes.filter((node) => node.online !== false).length,
  };
}

/** 按节点实测速率标定后调用 cost-ledger 的 estimateRunCost（同一把尺）。 */
export function estimateFarmCost(input: FarmCostInput): FarmCostEstimate {
  const imageGenerations = Math.max(0, finiteNonNegativeInt(input.imageGenerations, 0));
  const videoGenerations = Math.max(0, finiteNonNegativeInt(input.videoGenerations, 0));
  const rates = calibrateFarmRates(input.nodes ?? [], input.fallbackRates);
  const gpuSeconds =
    imageGenerations * rates.gpuSecondsPerImage + videoGenerations * rates.gpuSecondsPerVideo;
  const apiCalls = (imageGenerations + videoGenerations) * rates.apiCallsPerGeneration;
  const estimate = estimateRunCost(
    {
      apiCalls,
      gpuSeconds,
      ...(input.localOnly === true ? { localOnly: true } : {}),
    },
    input.prices,
  );
  const unmeasured = [...estimate.unmeasured];
  if (imageGenerations > 0 && rates.missing.includes("gpuSecondsPerImage")) {
    unmeasured.push("节点实测速率（gpuSecondsPerImage）");
  }
  if (videoGenerations > 0 && rates.missing.includes("gpuSecondsPerVideo")) {
    unmeasured.push("节点实测速率（gpuSecondsPerVideo）");
  }
  if (imageGenerations + videoGenerations > 0 && rates.missing.includes("apiCallsPerGeneration")) {
    unmeasured.push("节点实测速率（apiCallsPerGeneration）");
  }
  return { ...estimate, calibratedRates: rates, unmeasured };
}

/** 从估算结果裁剪出写入 run 摘要的纯数据。 */
export function farmSummaryOf(estimate: FarmCostEstimate): RunFarmSummary {
  return {
    calibratedRates: estimate.calibratedRates,
    estimatedApiCalls: estimate.apiCalls,
    estimatedCost: normalizeEstimatedCost(estimate),
    estimatedGpuSeconds: estimate.gpuSeconds,
    localOnly: estimate.localOnly,
    unmeasured: estimate.unmeasured,
  };
}

function normalizeEstimatedCost(estimate: RunEstimate): number | null {
  if (estimate.localOnly) {
    return null;
  }
  if (estimate.gpuCost === null && estimate.apiCost === null) {
    return null;
  }
  const total = Math.round(((estimate.gpuCost ?? 0) + (estimate.apiCost ?? 0)) * 100) / 100;
  return total;
}

/** 持久化 run.farmSummary 的宽容读法；不是合法形状 → null（旧 run 不受影响）。 */
export function normalizeRunFarmSummary(raw: unknown): RunFarmSummary | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const rates = asRecord(rec["calibratedRates"]);
  if (!rates) {
    return null;
  }
  const missing = readStringArray(rates["missing"]);
  return {
    calibratedRates: {
      apiCallsPerGeneration: finiteNonNegativeInt(rates["apiCallsPerGeneration"], 0),
      gpuSecondsPerImage: finiteNonNegativeInt(rates["gpuSecondsPerImage"], 0),
      gpuSecondsPerVideo: finiteNonNegativeInt(rates["gpuSecondsPerVideo"], 0),
      missing,
      nodeCount: finiteNonNegativeInt(rates["nodeCount"], 0),
    },
    estimatedApiCalls: finiteNonNegativeInt(rec["estimatedApiCalls"], 0),
    estimatedCost:
      typeof rec["estimatedCost"] === "number" && Number.isFinite(rec["estimatedCost"])
        ? rec["estimatedCost"]
        : null,
    estimatedGpuSeconds: finiteNonNegativeInt(rec["estimatedGpuSeconds"], 0),
    localOnly: rec["localOnly"] === true,
    unmeasured: readStringArray(rec["unmeasured"]),
  };
}
