// run 引擎异步等待步：按拍休眠 + 超时收口（逐镜视频生成 / 成片合成都走这一份）。
import { productionRepository } from "~/lib/core/repository-production";
import type { ProductionRun } from "~/lib/production/run-types";
import { sleep } from "~/lib/with-timeout";

/** 等待拍间隔（毫秒）。 */
export const TICK_MS = 4000;

/** 等待预算换算成人读分钟数（超时文案用）。 */
export function waitTimeoutMinutes(maxTicks: number): number {
  return Math.round((maxTicks * TICK_MS) / 60_000);
}

/**
 * 等待一拍：预算内落库并休眠（调用方退还给执行步数预算），超预算落 failed 并返回 true。
 */
export async function waitForAsyncStep(
  userId: string,
  projectId: string,
  run: ProductionRun,
  state: { filmWaitMaxTicks: number; filmWaitTicks: number },
  timeoutError: string,
): Promise<boolean> {
  state.filmWaitTicks += 1;
  if (state.filmWaitTicks > state.filmWaitMaxTicks) {
    await productionRepository.saveEngineRun(
      userId,
      projectId,
      { ...run, status: "failed", error: timeoutError },
      new Date().toISOString(),
    );
    return true;
  }
  await productionRepository.saveEngineRun(userId, projectId, run, new Date().toISOString());
  await sleep(TICK_MS);
  return false;
}
