// 依赖注入接缝与进程级单例（#6444 从 `executor-cli.ts` 拆出）：
// 纯 Node 宿主的三条 server-only 侧依赖（logger / taskRepository / resolveComfyBase）的
// lazy 通道、诊断用的 `cliWarn`、整树回收、临时工作流目录与它的保留窗清理、
// 正在跑的 comfy-cli 子进程表。

import { sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import { fireAndForget } from "~/lib/async/async-action";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import type { ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { applyRawOverrides } from "./raw-overrides";
import { forgetCliProc, recordCliProc } from "./cli-procs-ledger";

/* 进度落库失败已留痕的任务（ISSUE #4268）：进度事件高频，每个任务只记第一次
 * 失败防刷屏；集合带上限（超限清空重来），不随任务数无界增长。 */
export const progressPersistWarned = new Set<string>();

/* ── 依赖注入接缝（P3 §5 第 1 期·第三步·执行批） ────────────────────── */

export type LoggerLike = { warn(msg: string): void };
export async function loadRealTaskRepo() {
  return (await import("../core/repository")).taskRepository;
}
async function loadRealResolveComfyBase() {
  return (await import("./client")).resolveComfyBase;
}
export type TaskRepoForCli = Pick<
  Awaited<ReturnType<typeof loadRealTaskRepo>>,
  "markRunning" | "updateProgress"
>;
export type ResolveComfyBaseFn = () => Promise<string>;

/** 本模块用到的三条 server-only 侧依赖的最小形状。host（Next 侧无需、executor
 *  host 必用）通过 `configureExecutorCli` 覆盖任一条；未覆盖的走 lazy 兜底。 */
export type ExecutorCliDeps = {
  logger: LoggerLike;
  resolveComfyBase: ResolveComfyBaseFn;
  taskRepo: TaskRepoForCli;
};

let depsOverride: Partial<ExecutorCliDeps> = {};

export function configureExecutorCli(next: Partial<ExecutorCliDeps>): void {
  depsOverride = { ...depsOverride, ...next };
}

/** logger 是**诊断通道**：加载即 fire-and-forget 拉 Next 侧真单例；拿不到
 *  （纯 Node 未 configure、或 logger 内部 dynamic import 撞 server-only throw）
 *  时 `cliWarn` 静默 skip，与 runner-state / trace 的契约同构。 */
let loggerRef: LoggerLike | null = null;
void import("~/lib/core/logger")
  .then((m) => {
    loggerRef ??= m.logger;
  })
  .catch(() => {
    /* 静默：诊断通道不得把生成带崩 */
  });

export function cliWarn(msg: string): void {
  (depsOverride.logger ?? loggerRef)?.warn(msg);
}

/** 看门狗共用的整树回收（硬规则 3，#4603）：comfy-cli 若带出子进程，单杀
 * leader 会留孤儿。收口走 fireAndForget（定时器回调是同步上下文）。 */
export function killCliTree(taskId: string, child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  fireAndForget(killProcessTree({ pid, detached: false, force: true }), (e) => {
    cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `回收 comfy-cli 进程树失败（task=${taskId}）`)}`);
  });
}

/* 临时工作流目录的形状只有这一份出处：写入（executeViaComfyCli）与
 * 清理（settle 时的删除 + reaper 的兜底扫描）都引用它，别处不重拼。 */
export const TEMP_WORKFLOW_DIR = path.join(process.cwd(), "temp", "comfy-cli");
/** 崩溃孤儿的保留窗：进程在「写完」与「收口」之间崩掉时文件会留下，
 * 按 mtime 留一小时余量再删（收口即删是正常路径，这里只兜孤儿）。
 *
 * 必须导出：它是公开签名 `pruneTempWorkflowFiles.maxAgeMs` 的缺省值，注释里的
 * `{@linkcode}` 也指它——typedoc 只收「从入口可达且带 export」的符号，不导出
 * 会让 API 文档自检报「resolved but is not included」（ISSUE #4407 / 先例 #2835）。 */
export const TEMP_WORKFLOW_MAX_AGE_MS = 60 * 60_000;

/**
 * 清理崩溃残留的临时工作流文件（#4225）：正常路径在任务收口（settle）时就删，
 * 这里只兜「写完与收口之间进程崩掉」的孤儿——按 mtime 留 {@linkcode TEMP_WORKFLOW_MAX_AGE_MS}
 * 的余量，目录不存在 / 读不到就整轮跳过（诊断通道，不参与业务退码）。
 * reaper 的 `sweepOnce` 每拍顺带跑一次。
 */
export async function pruneTempWorkflowFiles(
  maxAgeMs: number = TEMP_WORKFLOW_MAX_AGE_MS,
  dir: string = TEMP_WORKFLOW_DIR,
): Promise<void> {
  let entries: Array<string>;
  try {
    entries = await fs.readdir(dir);
  } catch {
    /* 目录不存在 = 没有残留 */
    return;
  }
  const cutoff = Date.now() - maxAgeMs;
  await Promise.all(
    entries
      .filter((name) => name.startsWith("wf-") && name.endsWith(".json"))
      .map(async (name) => {
        try {
          const stat = await fs.stat(path.join(dir, name));
          if (stat.mtimeMs < cutoff) {
            await fs.unlink(path.join(dir, name));
          }
        } catch {
          /* catch-ignore: 单个文件失败（被并发收口删掉 / 句柄占用）不影响其余 */
        }
      }),
  );
}

/** taskRepo / resolveComfyBase 是关键路径：拿不到（未注入 + 纯 Node dynamic
 *  import 撞 server-only）→ 让 `executeViaComfyCli` 的 await 直接 reject，
 *  caller（executor-dispatch）感知。 */
export async function resolveTaskRepo(): Promise<TaskRepoForCli> {
  if (depsOverride.taskRepo) {
    return depsOverride.taskRepo;
  }
  return loadRealTaskRepo();
}

export async function resolveBaseFn(): Promise<ResolveComfyBaseFn> {
  if (depsOverride.resolveComfyBase) {
    return depsOverride.resolveComfyBase;
  }
  return loadRealResolveComfyBase();
}

// 保持 executor.ts barrel 的 `applyRawOverrides` 导出不变
//（纯逻辑已抽到 ./raw-overrides，这里仅透传）。
export { applyRawOverrides };

/* HMR 安全：comfy-cli 子进程表必须挂在 globalThis 上。
 *
 * 它是 QUEUED reaper 判定「任务是否仍被本进程认领」的三个信号之一
 * （见 reaper.ts 的 isTaskClaimedInProcess）。模块级 `new Map()` 在
 * Next.js/Turbopack 重新求值该模块时会得到一个**空 Map**，而另一个
 * 模块实例里正在跑的 comfy-cli 子进程句柄仍留在旧 Map 上——reaper 于是
 * 看不到在飞任务，把健康任务误判为孤儿并标 FAILED（原始路径的 DB 行在
 * comfy-cli 回传 prompt_id 前一直是 QUEUED/promptId=null）。
 * 同族单例（runner-state / reaper 定时器 / lifecycle 启动锁）都已挂在
 * globalThis 上，这里补齐最后一个漏网项。 */

declare global {
  /* #6444 清账：进程级那一格去掉前导下划线（它只是 globalThis 上的私有槽）。 */
  var comfyCliProcsV1: Map<string, ChildProcess> | undefined;
}

export const cliProcs: Map<string, ChildProcess> = (globalThis.comfyCliProcsV1 ??= new Map<
  string,
  ChildProcess
>());

/** 登记一个在飞 comfy-cli 子进程：进进程内表 + 落跨进程账本（`cli-procs-ledger.ts`）。
 *
 *  账本是给**监督者**的：宿主崩溃后它那几个子进程已经不在宿主下面（POSIX 被 init
 *  收养 / Windows 父进程终止后存活），「按宿主 pid 整树回收」抓不到它们，得照这份
 *  账逐个收。**只由宿主进程写**（判据 `COMFYAPP_HOST_CLI_PROCS` 由宿主自己设；
 *  Next 侧（inline）不设 ⇒ 写的是同一个默认路径，而 inline 的回收走 launcher
 *  整树，不读这份账，两者互不干扰）。 */
export function registerCliProc(taskId: string, child: ChildProcess): void {
  cliProcs.set(taskId, child);
  if (child.pid !== undefined) {
    recordCliProc({ pid: child.pid, taskId });
  }
}

/** 摘掉一个 comfy-cli 的登记（进程内表 + 跨进程账本），任务收口时调。 */
export function unregisterCliProc(taskId: string): void {
  const child = cliProcs.get(taskId);
  cliProcs.delete(taskId);
  if (child?.pid !== undefined) {
    forgetCliProc({ pid: child.pid, taskId });
    return;
  }
  forgetCliProc({ taskId });
}
