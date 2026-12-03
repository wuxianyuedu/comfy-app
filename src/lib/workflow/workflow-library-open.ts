// ── 工作流库的「打开某条工作流」请求（#5713）─────────────────────────────
// 模型测试页要能把「未完成工坊封装」的工作流直接送到库里的对应详情（默认停在
// 「编辑对外参数」页签）。工作流库是常驻页签、也可能是**首次**挂载，纯广播事件
// 会丢；这里先记一份 pending，再切视图，由库视图在挂载 / 激活时消费。
// 不新增状态字段：pending 是一次性命令，不是库的数据模型（issue #5713 复用检索）。

import { emitAppEvent } from "../app-events";

let pendingWorkflowId: string | null = null;

/** 记录目标工作流并广播切到「工作流库」视图。 */
export function requestWorkflowOpen(workflowId: string): void {
  pendingWorkflowId = workflowId;
  emitAppEvent("workspace:navigate", { view: "workflows" });
}

/** 取走一次性目标（消费即清）；没有请求时返回 null。 */
export function takePendingWorkflowOpen(): string | null {
  const id = pendingWorkflowId;
  pendingWorkflowId = null;
  return id;
}
