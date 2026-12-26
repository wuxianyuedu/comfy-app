/**
 * 把 Render Farm 成本估算读数接到 run 摘要：在线节点（心跳 TTL 内）实测速率
 * 经 `estimateFarmCost` 标定后写入 `run.farmSummary`；无在线节点时保持原值
 * （不影响普通单机 run 的既有摘要与预算行为）。
 */
import "server-only";

import { renderFarmRepository } from "~/lib/core/repository-render-farm-server";
import { isRenderNodeOnline } from "~/lib/production/render-farm";
import {
  estimateFarmCost,
  farmSummaryOf,
  type RunFarmSummary,
} from "~/lib/production/render-farm-cost";
import type { ProductionRun, ProductionRunView } from "~/lib/production/run-types";

function sameSummary(a: RunFarmSummary | null, b: RunFarmSummary): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 读在线节点并刷新 `run.farmSummary`；无在线节点或估算未变化时原样返回。 */
export async function attachRunFarmSummary(
  run: ProductionRun,
  view: ProductionRunView,
  now: Date = new Date(),
): Promise<ProductionRun> {
  const nodes = (await renderFarmRepository.listRenderNodes()).filter((node) =>
    isRenderNodeOnline(node, now),
  );
  if (nodes.length === 0) {
    return run;
  }
  const shotCount = view.shots.length;
  const prices = run.spend.prices;
  const hasPrices = prices.apiPerCall !== undefined || prices.gpuPerSecond !== undefined;
  const estimate = estimateFarmCost({
    imageGenerations: shotCount,
    localOnly: run.spend.unit === "gpuSeconds" && !hasPrices,
    nodes: nodes.map((node) => ({ online: true, rates: node.rates })),
    prices,
    videoGenerations: shotCount,
  });
  const farmSummary = farmSummaryOf(estimate);
  if (sameSummary(run.farmSummary, farmSummary)) {
    return run;
  }
  return { ...run, farmSummary };
}
