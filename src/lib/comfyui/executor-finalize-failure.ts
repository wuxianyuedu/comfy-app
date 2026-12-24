/* ── 失败收口（`executor-finalize` 的拆分件）──
 *
 * `fail` 与 `finalizeFailure` 两块：前者先抢终态再转给后者；后者**不做 settled
 * 判断**，调用方必须已经抢到。单独一份是为了让 `completeInner` 的紧急收口
 * （下载 / 落盘 / 写库失败时兜底）与主入口互相 import 不成环。
 */

/**
 * `executor-finalize.ts` — 任务终态收口（成功下载 / 失败落库）
 * ===========================================================================
 *
 * 终态收口：把一次执行的结束（成功下载 / 失败落库）收到一处。
 *   - `complete`               完成入口：抢终态 → `completeInner` → 兜底失败
 *                              （住在主件 `executor-finalize.ts`，本文件不 import 它，
 *                              故这里不给链接——`{@link}` 只在本文件作用域内解得到）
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
import { friendlyError } from "./executor-errors";
import { kickQueue } from "./executor-continuation";
import { writeTerminal } from "./executor-write-retry";
import {
  state,
  log,
  persistLogs,
  persistRawCli,
  claimFinalize,
  claimSettle,
  releaseDispatchSlot,
  forgetTaskFootprint,
} from "./runner-state";
import type { ValidationError } from "./validation";
import { resolveRuntimeLogger, resolveTaskRepo } from "./executor-finalize-deps";

export { configureExecutorFinalize, loadRealTaskRepo } from "./executor-finalize-deps";
export type {
  ExecutorFinalizeDeps,
  GetViewLike,
  RuntimeLoggerLike,
  TaskRepoLike,
} from "./executor-finalize-deps";

/** 对外的失败入口：先抢终态，再收口。
 *  `validationErrors` 为可选的结构化校验错误（ComfyUI /prompt 的
 *  `node_errors` 拆解），仅在「提交即校验失败」路径传入；其它失败
 *  （超时/执行异常）不携带，落库为 null。 */
export async function fail(
  taskId: string,
  promptId: string,
  error: unknown,
  validationErrors?: Array<ValidationError>,
) {
  if (!claimSettle(taskId)) {
    return;
  }
  await finalizeTerminalFailure(taskId, promptId, error, "FAILED", validationErrors);
}

/** 超时失败入口：与 `fail` 同形，但终态落 `TIMEOUT`，不混进普通失败。 */
export async function failTimeout(taskId: string, promptId: string, error: unknown) {
  if (!claimSettle(taskId)) {
    return;
  }
  await finalizeTerminalFailure(taskId, promptId, error, "TIMEOUT");
}

/** 真正的失败收口。**不做 settled 判断** —— 调用方必须已经抢到终态。
 *  `error` 故意放宽为 `unknown`：ComfyUI 的 `execution_error.exception_message`
 *  在某些版本（kaytool v0.28）里是结构化对象，`friendlyError` 会剥出真正的
 *  `.message`/`.exception_message`，而不是直接 toString() 成 "[object Object]"。*/
export async function finalizeFailure(
  taskId: string,
  promptId: string,
  error: unknown,
  validationErrors?: Array<ValidationError>,
) {
  await finalizeTerminalFailure(taskId, promptId, error, "FAILED", validationErrors);
}

/** 真正超时收口：不做 settled 判断，状态显式落 `TIMEOUT`。 */
export async function finalizeTimeout(taskId: string, promptId: string, error: unknown) {
  await finalizeTerminalFailure(taskId, promptId, error, "TIMEOUT");
}

async function finalizeTerminalFailure(
  taskId: string,
  promptId: string,
  error: unknown,
  status: "FAILED" | "TIMEOUT",
  validationErrors?: Array<ValidationError>,
) {
  // 与 completeInner 同一套 lazy 依赖，只取本函数用到的两条（getView 在成功分支
  // 才用，这里不 resolve）。taskRepository 是关键路径（拿不到 → reject 让 caller
  // 感知），taskRuntimeLog 是诊断通道（可 null、静默 skip）。
  const taskRepository = await resolveTaskRepo();
  const taskRuntimeLog = await resolveRuntimeLogger();
  const s = state();
  const friendly = friendlyError(error) || (status === "TIMEOUT" ? "任务超时" : "任务失败");
  /* 一次性落库锁：同一任务可能被 executor（complete/fail 的异常分支）、
   *  看门狗、reaper 多条路径同时尝试收口。首个写入者落库 + 写日志，其余
   *  直接跳过——否则后写入的原因会覆盖先写入的，SSE（执行日志）与
   *  DB / 应用日志就会显示两个互相矛盾的失败原因。 */
  if (!claimFinalize(taskId)) {
    log(taskId, "warn", `跳过重复收口：终态已由其它路径落库（本次原因：${friendly}）`);
    /* 仍需释放活跃槽位并推进队列，否则重复收口会把队列卡死。 */
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }
  /* 失败分支同样打出总耗时：让用户知道「这个任务其实跑了 Xs 才失败」，而不是
   * 「它一上来就死了」。 */
  const startedAt = s.startedAt.get(taskId);
  const elapsedSuffix =
    startedAt === undefined
      ? ""
      : `（已运行 ${Math.max(0, Math.round((Date.now() - startedAt) / 100) / 10)}s）`;
  log(
    taskId,
    "error",
    `✗ 生成${status === "TIMEOUT" ? "超时" : "失败"}：${friendly}${elapsedSuffix}`,
  );

  const outcome = await writeTerminal(taskId, status === "TIMEOUT" ? "超时收口" : "失败收口", () =>
    status === "TIMEOUT"
      ? taskRepository.finalizeTimeout(taskId, friendly)
      : taskRepository.finalizeFailure(
          taskId,
          friendly,
          validationErrors !== undefined && validationErrors.length > 0
            ? validationErrors
            : undefined,
        ),
  );
  if (outcome !== "written") {
    /* 典型现场：用户先点取消（行已是 CANCELLED），随后被 kill 的执行进程走到
     *  这里——守卫把它挡成「不改写别人的终态」。后面的清理照做（槽位、内存映射、
     *  日志），只有落库这一步没发生。 */
    log(taskId, "warn", `失败收口未落库（${outcome}）：终态已由别处落定或归属不属于本进程`);
  }

  await persistLogs(taskId);
  await persistRawCli(taskId);
  taskRuntimeLog?.error(`任务${status === "TIMEOUT" ? "超时" : "失败"} ${taskId}: ${friendly}`);
  /* 与成功分支同一份清理（键表见 runner-state）：`executedWorkflow` 过去只在成功
   * 分支清，失败分支一直留着 —— 既泄漏内存，又让「本进程还在执行这一行」被
   * reaper 的 `isTaskClaimedInProcess` 读成真的，把孤儿回收永久挡住。 */
  forgetTaskFootprint(taskId, promptId);
  /*  这里过去先发一个合成 "state"、再发一个 "error" 事件：那时 SSE 订阅的
   *  是进程内 EventEmitter，缺了这两帧，画布的节点会永远停在「生成中」。现在
   *  SSE 只读库（ADR §13-3C），上面的 finalizeFailure 落库加 persistLogs 就是
   *  客户端看到失败的唯一来源——两种宿主同形，事件顺序也就不再是契约。 */
  kickQueue();
}
