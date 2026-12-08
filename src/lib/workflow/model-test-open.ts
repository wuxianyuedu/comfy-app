// ── 「去测试模型」的跨页请求（#6358）──────────────────────────────────
// 工作流库详情要能把某条工作流直接送到「测试模型」页并预选它。测试模型页是
// 懒分块 + 常驻页签，纯广播事件会丢（派发那一刻读侧可能还没挂）；这里先记一份
// pending，再切视图，由测试模型页在落定后消费 —— 与 `workflow-library-open`
// 同一条形状（那边是反方向：测试页 → 工作流库）。

import { emitAppEvent } from "../app-events";

/** 一条待预选的测试目标：`mode` 为空串 = 由测试页按工作流声明挑一个默认模式。 */
export type ModelTestOpenRequest = { mode: string; workflowId: string };

let pending: ModelTestOpenRequest | null = null;

/** 记录目标工作流并广播切到「测试模型」视图。 */
export function requestModelTestOpen(workflowId: string, mode = ""): void {
  pending = { mode, workflowId };
  emitAppEvent("workspace:navigate", { view: "model-test" });
}

/** 取走一次性目标（消费即清）；没有请求时返回 null。 */
export function takePendingModelTestOpen(): ModelTestOpenRequest | null {
  const request = pending;
  pending = null;
  return request;
}
