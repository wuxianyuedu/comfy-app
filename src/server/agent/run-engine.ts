/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// 服务端 run 执行引擎（Phase 6 · P6-2）：消费 P6-1 的 run + 规划器，把「AI 自主把整条流水线跑到成片」
// 落成一次**可重入的推进循环**。每步重读 `production` + run 再决定动作、执行、写回，按 `approvalMode`
// 决定是否停下；且用户「暂停/取消」下一 tick 见 status≠running 即让位。动作派发与单拍收口在
// `run-engine-tick.ts`，本文件只管推进循环与在飞互斥。
import "server-only";

import { errorMessage } from "~/lib/error-message";
import { markRunFailedIfRunning, runEngineTick, type EngineTickState } from "./run-engine-tick";

export { gateStageFor } from "./run-action-stage";

const MAX_TICKS = 240;

/**
 * per-project 在飞互斥：同一 (user, project) 只允许一个推进循环并发运行，
 * 后续 kick 复用同一条 promise 让位，避免重复执行动作与状态竞态。
 *
 * 挂 `globalThis`：dev 的 HMR 会重新求值本模块，模块级 Map 会换新、
 * 旧循环的 promise 从新表里消失 → 同一项目被再起一条推进循环（重复执行动作）。
 * film 侧监看表（orchestrator 的 `filmWatchInFlight_v1`）是同款问题同款修法；
 * 键名带版本号是既定坑位写法（`??=` 只认键名，不给旧单例补字段）。
 */
declare global {
  var runEngineActiveLoops_v1: Map<string, Promise<void>> | undefined;
}

function activeLoops(): Map<string, Promise<void>> {
  return (globalThis.runEngineActiveLoops_v1 ??= new Map<string, Promise<void>>());
}

/** 仅测试用：清空推进循环互斥状态，避免跨用例/异常泄漏导致后续调用被误判为“已在运行”。 */
export function resetRunLoopGuardsForTest(): void {
  activeLoops().clear();
}

/**
 * 推进 run 到下一个停点（等点头 / 完成 / 失败 / 被暂停）。fire-and-forget 调用即可；
 * 内部对每步失败落 failed，不抛给调用方。同一 (user, project) 已有循环在跑时复用同一 promise。
 * `filmWaitMaxTicks` 只给测试注入小预算用（测试要能当场跑完等待上界）。
 */
export async function advanceRunLoop(
  userId: string,
  projectId: string,
  opts: { filmWaitMaxTicks?: number } = {},
): Promise<void> {
  const key = `${userId}:${projectId}`;
  const existing = activeLoops().get(key);
  if (existing) {
    return existing;
  }
  const loop = advanceRunLoopOnce(userId, projectId, opts).finally(() => {
    if (activeLoops().get(key) === loop) {
      activeLoops().delete(key);
    }
  });
  activeLoops().set(key, loop);
  return loop;
}

async function advanceRunLoopOnce(
  userId: string,
  projectId: string,
  opts: { filmWaitMaxTicks?: number } = {},
): Promise<void> {
  const state: EngineTickState = {
    autoBudget: opts.filmWaitMaxTicks === undefined,
    filmWaitMaxTicks: opts.filmWaitMaxTicks ?? 0,
    filmWaitTicks: 0,
  };
  try {
    for (let tick = 0; tick < MAX_TICKS; tick++) {
      const outcome = await runEngineTick(userId, projectId, state);
      if (outcome === "stop") {
        return;
      }
      if (outcome === "wait") {
        tick -= 1; // 本拍只是等待，退还给执行步数预算
      }
    }
    await markRunFailedIfRunning(userId, projectId, "执行引擎步数超限");
  } catch (error: unknown) {
    try {
      await markRunFailedIfRunning(userId, projectId, errorMessage(error, "执行引擎异常"));
    } catch {
      /* catch-ignore: 落 failed 也失败：放弃，靠下一次 status 轮询暴露僵尸 run */
    }
  }
}
