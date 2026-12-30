/* ── 收口层的**依赖注入接缝**（`executor-finalize` 的拆分件）──
 *
 * host 在 boot 时注入自带的一份 `taskRepository` / `getView` / 运行日志写入器；
 * 未注入时按「Next 侧」兜底（lazy 动态 import）。判据与文案逐字来自拆分前那份。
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
import { state } from "./runner-state";

/* ── 依赖注入接缝（P3 §5 第 1 期·第三步） ─────────────────────────────── */

/** 三条 server-only 侧依赖的最小形状。宿主（Next 或 executor host）通过
 *  `configureExecutorFinalize` 覆盖任一条；未覆盖的走 dynamic import 兜底。
 *  类型通过 `Awaited<ReturnType<typeof loadRealTaskRepo>>` 从真实例反推，
 *  避开 eslint `consistent-type-imports` 对 `typeof import(...)` 型位的禁用。 */
export async function loadRealTaskRepo() {
  return (await import("../core/repository")).taskRepository;
}
export type TaskRepoLike = Pick<
  Awaited<ReturnType<typeof loadRealTaskRepo>>,
  "findExecutionMeta" | "finalizeSuccessWithImages" | "finalizeFailure" | "finalizeTimeout"
>;
export type GetViewLike = (filename: string, subfolder: string, type: string) => Promise<Buffer>;
export type RuntimeLoggerLike = {
  error(msg: string, ctx?: unknown): void;
  info(msg: string, ctx?: unknown): void;
  /** 真实运行日志器（app-runtime-log）本就有 warn 档；此前类型漏了它，
   *  导致「该用 warn 的失败」只能降级成 info 或错用 error（ISSUE #4270）。 */
  warn(msg: string, ctx?: unknown): void;
};
export type ExecutorFinalizeDeps = {
  getView: GetViewLike;
  runtimeLog: RuntimeLoggerLike;
  taskRepo: TaskRepoLike;
};

let depsOverride: Partial<ExecutorFinalizeDeps> = {};

/** 显式注入宿主侧的实现。executor host 需在 boot 时至少提供 `taskRepo` 与
 *  `getView`（关键路径），`runtimeLog` 缺省则退化为静默 skip。
 *  Next server 侧不需要调用本函数——首次 getDeps 会走 dynamic import 拿真单例。 */
export function configureExecutorFinalize(next: Partial<ExecutorFinalizeDeps>): void {
  depsOverride = { ...depsOverride, ...next };
}

export async function resolveTaskRepo(): Promise<TaskRepoLike> {
  if (depsOverride.taskRepo) {
    return depsOverride.taskRepo;
  }
  return loadRealTaskRepo();
}

export async function resolveGetView(): Promise<GetViewLike> {
  if (depsOverride.getView) {
    return depsOverride.getView;
  }
  return (await import("./client")).getView;
}

/** runtime log 是**诊断通道**：拿不到（未注入 + 纯 Node dynamic import 撞
 *  server-only）时静默 skip，与旧契约「日志挂不上不阻塞收口」同构。 */
let runtimeLoggerCache: RuntimeLoggerLike | null | undefined;
export async function resolveRuntimeLogger(): Promise<RuntimeLoggerLike | null> {
  if (depsOverride.runtimeLog) {
    return depsOverride.runtimeLog;
  }
  if (runtimeLoggerCache !== undefined) {
    return runtimeLoggerCache;
  }
  try {
    const { createAppRuntimeLogger } = await import("~/lib/log/app-runtime-log");
    runtimeLoggerCache = createAppRuntimeLogger("task");
  } catch {
    runtimeLoggerCache = null;
  }
  return runtimeLoggerCache;
}

/** ComfyUI `status.messages` 条目是 `[type, payload?]` 元组，payload 形状随
 *  版本漂移 —— 只按本层读取的两个位置（`[0]` 类型名 / `[1].exception_message`）
 *  做窄化，其余原样保留。 */
export function statusMessageTypeOf(msg: unknown): unknown {
  return Array.isArray(msg) ? msg[0] : undefined;
}

export function executionErrorMessageOf(msg: unknown): unknown {
  if (!Array.isArray(msg)) {
    return undefined;
  }
  const payload: unknown = msg[1];
  return isRecord(payload) ? payload["exception_message"] : undefined;
}

/** 只收字符串数组；不是数组（或含非字符串元素）时回落空数组。 */
export function isStringArray(v: unknown): v is Array<string> {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

/** runner-state 的 `executedWorkflow` 是 `Map<string, unknown>`（不在本次 8 文件
 *  改动范围内）—— 经这里统一收口为 `unknown` 读取；`undefined` 归一为 `null`
 *  与拆分前一致（completeInner 内两者等价）。 */
export function executedWorkflowOf(taskId: string): unknown {
  /* SAFETY: 类型断言已复核 */
  const map = state().executedWorkflow as ReadonlyMap<string, unknown>;
  return map.get(taskId) ?? null;
}

/** 完成入口：抢终态 → completeInner → 兜底失败。 */
