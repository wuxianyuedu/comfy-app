/** 代码成片渲染状态的口径（唯一出处）：运行器 / 仓储 / SSE / 客户端共用。
 *
 * 状态机：`PENDING → RUNNING → DONE | FAILED | CANCELLED`。
 *  - `PENDING`：行已建、还没被运行器领走（排队中）。
 *  - `RUNNING`：运行器已领走并起了 Blender/ffmpeg。
 *  - `DONE`：产物已落盘且帧数核对通过。
 *  - `FAILED`：启动失败 / 非零退出 / 帧数不符 / 编码失败；`error` 带可读原因。
 *  - `CANCELLED`：用户取消（进程整树回收）。
 *
 * 终态一旦写下就不再被运行器覆盖（仓储的条件写 `finishIfRunning` 保证取消
 * 与完成之间的赛跑不会把 `CANCELLED` 改成 `DONE`）。
 */

export const RENDER_STATUSES = ["PENDING", "RUNNING", "DONE", "FAILED", "CANCELLED"] as const;

export type RenderStatus = (typeof RENDER_STATUSES)[number];

/** 非终态（仍在排队或渲染中）。 */
export function isActiveRenderStatus(status: string): boolean {
  return status === "PENDING" || status === "RUNNING";
}

/** 终态（不会再有新帧 / 不需要再轮询）。 */
export function isTerminalRenderStatus(status: string): boolean {
  return status === "DONE" || status === "FAILED" || status === "CANCELLED";
}

/** SSE 轮询遇到「行被删」时的帧值：与 task 侧 `TASK_STREAM_STATUS_NOT_FOUND` 同形态。 */
export const RENDER_STREAM_STATUS_NOT_FOUND = "NOT_FOUND";
