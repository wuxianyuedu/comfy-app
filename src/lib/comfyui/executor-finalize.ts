/**
 * `executor-finalize.ts` — 任务终态收口（成功下载 / 失败落库）
 * ===========================================================================
 *
 * 终态收口：把一次执行的结束（成功下载 / 失败落库）收到一处。
 *   - `complete`              完成入口：抢终态 → `completeInner` → 兜底失败
 *   - `completeInner`          拉 history、收集产物、下载落盘、双写 DB、
 *                              写 manifest / workflow.json 快照
 *   - {@link fail}             对外失败入口（先抢终态再收口）
 *   - {@link finalizeFailure}  真正失败收口（不做 settled 判断）
 *
 * 依赖的通道层（claimSettle / fetchHistoryEntry）在 `executor-ws`，
 * 派发（领取 + 提交）在 `executor-dispatch`。
 *
 * @module comfyui/executor-finalize — 任务终态收口（成功下载 / 失败落库）
 */
// §18.4 三选一：本模块走第三类（纯 Node 宿主）——依赖登记在
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
// 三条 server-only 侧的静态值 import（`../core/repository` 的 taskRepository、
// `./client` 的 getView、`~/lib/log/app-runtime-log` 的 createAppRuntimeLogger）
// 全改成**首次调用时 dynamic import + 允许 configureExecutorFinalize 显式注入**。
// 与 runner-state / trace 同族——「静默 vs 抛错」的边界由调用点决定：DB / 拉取
// 图像是**关键路径**（拿不到 → reject 让 caller 感知），运行时日志是**诊断通道**
// （拿不到 → 静默 skip，与旧契约「日志挂不上不阻塞收口」同构）。
// 注意：本模块**自身**的静态边已解，但传递闭包（./client、./executor-history、
// ./executor-continuation 各自还静态引 server-only 侧）留在后续 PR 拆；登记进
// PURE_NODE_HOSTS 是"标方向 + 消化 scanner unguarded"，**不是**「现在就能在纯
// Node 里 import 本模块」的承诺。
import { isRecord } from "~/lib/is-record";
import { claimSettle } from "./runner-state";
import { completeInner } from "./executor-finalize-complete";
import { finalizeFailure } from "./executor-finalize-failure";
import { executedWorkflowOf } from "./executor-finalize-deps";

export { configureExecutorFinalize, loadRealTaskRepo } from "./executor-finalize-deps";
export type {
  ExecutorFinalizeDeps,
  GetViewLike,
  RuntimeLoggerLike,
  TaskRepoLike,
} from "./executor-finalize-deps";

/** 完成入口：抢终态 → completeInner → 兜底失败。 */
export async function complete(taskId: string, promptId: string) {
  if (!claimSettle(taskId)) {
    return;
  }
  const executedWorkflow = executedWorkflowOf(taskId);
  try {
    await completeInner(taskId, promptId, executedWorkflow);
  } catch (error) {
    // 下载 / 落盘 / 写库任何一步炸了，都必须把任务收口，否则队列同样会卡死。
    // catch-ignore: 失败信息已转成任务失败落库，由 finalizeFailure 对外暴露
    const failureMessage = isRecord(error) ? error["message"] : undefined;
    await finalizeFailure(taskId, promptId, failureMessage ?? "结果处理失败");
  }
}
export { fail, failTimeout, finalizeFailure, finalizeTimeout } from "./executor-finalize-failure";
