/* sequential-await: 逐个 pid 回收要按序等到确认，并发会让回收读数交错 */
// 宿主收尾时回收在飞 comfy-cli 的那一刀（`scripts/executor-host.mjs` 的 shutdown 调它）。
//
// 旧口径是「不在这里逐个 kill，交给 launcher 的整树回收」（ADR §8 的恢复语义）。那一刀
// 只在「应用退出、入口收整棵树」时成立 —— 宿主被监督者重启那一跳不走入口，于是宿主走掉
// 后它的 comfy-cli 还活着（POSIX 被 init 收养、Windows 父进程终止后存活）继续吃显存跑完
// 整轮，新宿主又领下一条：同机双跑。崩溃路径由监督者照跨进程账本收（见
// `cli-procs-ledger.ts` 与监督者），正常信号收尾就在这一刀里做：逐个整树回收 + 发
// interrupt，收完再让宿主 exit。
//
// 为什么收成「依赖注入」：宿主经 `host-runtime` 拿到的是同一个进程里的 `cliProcs` /
// `killProcessTree` / `interrupt`，本模块只表达「怎么收」，谁被收由调用方给 —— 单测也就
// 能直接喂形状，不必起真进程。
//
// §18.4 三选一：第三类（纯 Node 宿主可加载 —— 宿主经 tsx 加载执行链时连带加载本模块）
// ——无 `server-only`，也不 import 任何 Node 内建（句柄只要一个 `pid` 字段，见下）。
import { clearCliProcsLedger } from "./cli-procs-ledger";

/** 本模块只用句柄的 `pid` 一个字段，依赖就按那个最小形状收 —— 真实的
 *  `Map<string, ChildProcess>` 可以原样赋给它，用例也就不必假装是完整句柄。 */
export type CliProcHandle = { pid: number | undefined };

/** 收尾回收要用的那几件（宿主注入；形状即 `host-runtime` 再导出的那几个）。 */
export type ReapInFlightDeps = {
  // perfectionist(sort-object-types)：三个键按字母排。
  /** 本进程在飞的 comfy-cli 子进程表（taskId → 句柄）。 */
  cliProcs: Map<string, CliProcHandle>;
  /** 让 ComfyUI 停掉还在跑的那一轮（只杀 cli，它提交的 prompt 仍在服务端）。 */
  interrupt: () => Promise<unknown>;
  /** 整树回收（硬规则 3 的唯一出口 `killProcessTree`）。 */
  killProcessTree: (opts: ReapKillOptions) => Promise<unknown>;
};

/** 整树回收的入参（字段顺序按字母排：perfectionist 的 `sort-object-types`）。
 *  值与 `~/lib/process/kill-process-tree` 的 `KillProcessTreeOptions` 同形（那几格
 *  的 subset），宿主注入的就是它，这里只把「本模块用到的三格」写实。 */
export type ReapKillOptions = { detached: boolean; force: boolean; pid: number };

/**
 * 回收本进程在飞的所有 comfy-cli 子进程，并让 ComfyUI 中断当前这一轮；返回要写的
 * 日志行（没有在飞子进程时返回 `null` —— 绝大多数收尾属于这一档，不该刷一行）。
 *
 * **永不 reject**：收尾路径上的异常只会挡住 `process.exit`，那比少收一个进程更坏
 * （宿主卡在退出前），所以逐个 catch 掉、把读数如实写进返回的那一行。
 * @param deps 宿主注入的运行时句柄
 * @returns 日志行或 null
 */
export async function reapInFlightCliProcs(deps: ReapInFlightDeps): Promise<string | null> {
  const entries = [...deps.cliProcs.entries()];
  if (entries.length === 0) {
    return null;
  }
  let killed = 0;
  for (const [taskId, proc] of entries) {
    const pid = proc.pid;
    if (typeof pid === "number" && pid > 0) {
      /* `.then(ok, err)` 而不是 try/catch：收不掉的进程把它记进读数的 `killed` 差额
       * （与取消路径同形 —— 进程可能已自己退了），不中断整轮回收、也不吞掉不看。 */
      const ok = await deps.killProcessTree({ pid, detached: false, force: true }).then(
        () => true,
        () => false,
      );
      if (ok) {
        killed += 1;
      }
    }
    deps.cliProcs.delete(taskId);
  }
  /* 这批 pid 已经由本函数收过：清账，监督者不必再对它们补一刀（对死 pid 的回收
   * 无害，但会多留一行没有用的读数）。 */
  clearCliProcsLedger();
  /* interrupt 没发成时把原因写进读数：只杀 cli 它提交的 prompt 还在 ComfyUI 跑。 */
  const interrupt = await deps.interrupt().then(
    () => "sent",
    (error: unknown) => `failed:${error instanceof Error ? error.message : String(error)}`,
  );
  return `shutdown-reaped inFlight=${entries.length} killed=${killed} interrupt=${interrupt}`;
}
