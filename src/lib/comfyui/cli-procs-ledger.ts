// 在飞 comfy-cli 子进程的**跨进程账本**（父进程死了也要能被回收）。
//
// 为什么需要它：comfy-cli 是宿主 spawn 出来的独立进程。宿主崩溃（渲染 OOM / 被硬杀）
// 时宿主来不及清理，当宿主不是本进程的直接父进程之后（POSIX 被 init 收养、Windows
// 父进程终止后子进程默认存活），「按旧宿主 pid 整树回收」抓不到它 —— 那时它已经不在
// 旧宿主下面了。于是把「谁在飞」写成一份小文件，让监督者在重启宿主之前照单回收。
//
// 为什么落文件而不是进程内表：写的一方是宿主（崩溃的那个），读的一方是监督者
// （另一个进程）。跨进程只有落盘一条路，与宿主心跳（`host-heartbeat.ts`）同一形态。
//
// §18.4 三选一：第三类（纯 Node 宿主可加载 —— 宿主经 tsx 加载执行链时连带加载本
// 模块）——无 `server-only`，`node:fs` 就是本模块的存在理由（读 / 写那份账本）。
import fs from "node:fs";
import path from "node:path";

import { isRecord } from "~/lib/is-record";

/** 账本里的一行：某个 taskId 的 comfy-cli 子进程 PID。
 *  只记 pid，不记命令行：判据是「这一轮宿主自己写的账」，命令行的复用会把它自己
 *  搞混（PID 复用是另一条判据，由回收前的探活兜）。 */
export type CliProcEntry = { pid: number; taskId: string };

/** 默认落点：与宿主日志通道同目录（`log/current/services/`）。
 *  与监督者那边的缺省落点同形（两侧各写一份字面量、由用例对账，与心跳同一条口径）。 */
function defaultCliProcsLedgerPath(): string {
  return path.join(process.cwd(), "log", "current", "services", "executor-host-cli-procs.json");
}

/** 账本路径：`COMFYAPP_HOST_CLI_PROCS` 覆盖，缺省回落到上面的默认落点。 */
function cliProcsLedgerPath(): string {
  return process.env["COMFYAPP_HOST_CLI_PROCS"] ?? defaultCliProcsLedgerPath();
}

/** 要不要记账。
 *
 *  判据是 `COMFYAPP_HOST_CLI_PROCS` 在不在（由**监督者**拉起宿主时显式透传）：
 *  只有「有监督者管着的那份宿主」才需要这份跨进程账 —— 其它形态（inline 的 Next
 *  进程、单测直接调执行链）记了没人读，还会把仓库的 `log/` 写脏。
 *  同一份显式透传也是两侧路径对齐的那条线（监督者按自己的 cwd 算一次给宿主）。 */
function isCliProcsLedgerEnabled(): boolean {
  return (process.env["COMFYAPP_HOST_CLI_PROCS"] ?? "").trim() !== "";
}

/** 读账本；缺失 / 损坏 / 形状不对一律返回空数组（= 没有可回收的在飞子进程）。
 *  「读不到按空」在这一侧是安全的：它只决定「要不要多收几个 pid」，而收的是
 *  已经死掉的宿主的遗留件 —— 少收一个的后果由宿主启动时的 Q2 对账兜底。 */
function readCliProcsLedger(file: string = cliProcsLedgerPath()): Array<CliProcEntry> {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const out: Array<CliProcEntry> = [];
  for (const item of parsed) {
    if (!isRecord(item)) {
      continue;
    }
    const pid = item["pid"];
    const taskId = item["taskId"];
    if (typeof pid === "number" && Number.isInteger(pid) && pid > 0 && typeof taskId === "string") {
      out.push({ pid, taskId });
    }
  }
  return out;
}

/** 覆盖写整份账本（先写临时件再改名：监督者是**另一个进程**，读到半份就是空账、
 *  那几个在飞子进程就没人收了）。
 *
 *  写失败**不抛**（回收/诊断通道不得把执行带崩），而是把结果交回调用方：`false` 由
 *  调用方记进它自己的读数。 */
function writeCliProcsLedger(
  entries: ReadonlyArray<CliProcEntry>,
  file: string = cliProcsLedgerPath(),
): boolean {
  if (!isCliProcsLedgerEnabled()) {
    return false;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entries), "utf8");
    fs.renameSync(tmp, file);
    return true;
  } catch {
    /* 写失败：少一条回收线索，但任务执行与收口不受影响 */
    return false;
  }
}

/** 记账本（幂等）：同一 taskId 覆盖、同一 pid 去重。 */
export function recordCliProc(
  entry: CliProcEntry,
  file: string = cliProcsLedgerPath(),
): Array<CliProcEntry> {
  if (!isCliProcsLedgerEnabled()) {
    return readCliProcsLedger(file);
  }
  const next = readCliProcsLedger(file).filter(
    (row) => row.taskId !== entry.taskId && row.pid !== entry.pid,
  );
  next.push(entry);
  writeCliProcsLedger(next, file);
  return next;
}

/** 摘账（任务收口时）：按 taskId 或 pid 任一条命中即摘掉。 */
export function forgetCliProc(
  entry: Partial<CliProcEntry>,
  file: string = cliProcsLedgerPath(),
): Array<CliProcEntry> {
  if (!isCliProcsLedgerEnabled()) {
    return readCliProcsLedger(file);
  }
  const next = readCliProcsLedger(file).filter(
    (row) =>
      !(entry.taskId !== undefined && row.taskId === entry.taskId) &&
      !(entry.pid !== undefined && row.pid === entry.pid),
  );
  writeCliProcsLedger(next, file);
  return next;
}

/** 清账：这批 pid 已经由调它的一方收过（宿主正常收尾 / 监督者重启前回收），
 *  别让它们留在账上被再收一次（对死 pid 的回收无害，但 pid 复用时会误伤）。 */
export function clearCliProcsLedger(file: string = cliProcsLedgerPath()): void {
  writeCliProcsLedger([], file);
}
