// reaper 的地基：依赖注入接缝、tick 常量、进程级状态与三件小判据。
//
// 从 `reaper.ts` 拆出来的（那条文件顶到 800 行量级，规范要求每次改动都往小里走）。分工：
//   • `reaper.ts`         —— 两条 QUEUED 侧 sweeper + 生命周期（sweepOnce / start / stop）
//   • `reaper-running.ts` —— RUNNING 侧的对账 sweeper（最重的那一条）
//   • 本文件              —— 三者共用：`configureReaper` 注入、`resolveTaskRepo` 兜底、
//                            `reaperState`（globalThis 键，HMR 只留一个定时器）、
//                            `claimTerminal`（终态认领）、`queueEntries`、
//                            `isTaskClaimedInProcess`、`comfyHasActiveWorkflow`。
// 原先那几段「为什么这么判」的长注释随各自的函数留在函数上方，这里不重抄。

import { errorText } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";
import { logger } from "~/lib/core/logger";
import { safeFetch } from "~/lib/network/outbound-url-core";
import type { TaskClaimMode } from "../core/repository-task-impl";
import { resolveComfyBase } from "./client";
import { state, type RunnerState } from "./runner-state";

export async function loadRealTaskRepo() {
  return (await import("../core/repository")).taskRepository;
}
export type TaskRepoForReaper = Pick<
  Awaited<ReturnType<typeof loadRealTaskRepo>>,
  | "listStaleUnownedQueued"
  | "listStaleQueued"
  | "listStaleRunning"
  | "finalizeFailure"
  | "finalizeHostQueuedFailure"
  | "finalizeFromReaper"
>;

export type ReaperDeps = {
  /** 本进程扫哪一归属片（P3 §5 ADR §6 的灰度互斥）：Next 侧缺省 `'inline'`
   *  （NULL 归 inline，与全 NULL 的现存行集等价、零行为变化）；executor host
   *  boot 时注入 `'host'`，只收自己那份孤儿。 */
  owner: TaskClaimMode;
  /** RUNNING 行对账的年龄门槛（毫秒）。缺省 60s（给 ComfyUI 快速出图留确认窗口）；
   *  执行宿主置 0：宿主重启后要立刻按 promptId 向 ComfyUI 接管在飞任务，而本进程
   *  正在跑的 prompt 由 `promptToTask` / `cliProcs` 守卫跳过，不会被误对账。 */
  runningStaleMs?: number;
  taskRepo: TaskRepoForReaper;
};
let depsOverride: Partial<ReaperDeps> = {};

/** `resolveTaskRepo` 的「未注入」只警告一次：host 在 boot 注入**之前**必然先
 *  经历模块加载时的一次扫表（`startReaper()` 的模块副作用），那条路走 Next
 *  barrel 兜底会在 `server-only` 上 throw——这是预期内的跳过（下一轮/注入后
 *  正常），但真故障（Next 侧 barrel 加载失败）不能静默，所以留一行 warn。 */
let warnedUnconfigured = false;

/** executor host 在 boot 时注入自带 DB 句柄；Next 侧无需（走 dynamic import 兜底）。 */
/** 本进程扫哪一归属片（`depsOverride` 是模块级 `let`，不给外部直接读）。 */
export function reaperOwner(): TaskClaimMode {
  return depsOverride.owner ?? "inline";
}

export function configureReaper(next: Partial<ReaperDeps>): void {
  depsOverride = { ...depsOverride, ...next };
}

/** 返回 `null` = 「纯 Node 宿主且尚未 configureReaper」——调用方跳过本轮
 *  （回收幂等、下一轮还会来）。此前这条直连 dynamic import：throw 会变成
 *  **unhandled rejection**（实测 `scripts/executor-host.mjs` 加载本模块
 *  即炸两条），既不体面也污染退出路径。 */
export async function resolveTaskRepo(): Promise<TaskRepoForReaper | null> {
  if (depsOverride.taskRepo) {
    return depsOverride.taskRepo;
  }
  try {
    return await loadRealTaskRepo();
  } catch (error) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      logger.warn(
        `[comfyui] reaper 未注入 taskRepo 且 Next barrel 不可达（预期于纯 Node 宿主 boot 注入前），本轮跳过：${errorText(error, "loadRealTaskRepo")}`,
      );
    }
    return null;
  }
}

/* ── DB 侧的「无主 QUEUED」回收器（死信出口）─────────────────────────
 * 判据（ISSUE #1204 起）：`QUEUED` + 无 `promptId` + 未收口 + 年龄过 `STALE_MS`
 *   + **不属于任何已知归属片**（`claimedBy` 既不是 inline 也不是 host）。最后一条
 *   就是本条规则的全部用处：正常数据永远不匹配它，它只给「写着归属、却没有任何宿主
 *   会去领」的畸形行留一个用户可见出口（硬规则 4：失败必须有日志与可见出口）。
 *
 * 为什么以前不是这样：这条 sweeper 生于 push 模型，那时「`QUEUED` 且无 `promptId`」
 *   有两种完全不同的含义——(1) 没人管了（孤儿，该判死）；(2) raw UI 路径已经把任务
 *   交给了 comfy-cli 子进程，而 comfy-cli 在 POST 给 ComfyUI 之前**不会**把行翻成
 *   `RUNNING`、也不写 `promptId`（健康在飞）。所以判死条件是「aged 过 `STALE_MS`
 *   且本进程内存查不到足迹」，再配下方那层向 ComfyUI 要**外部证据**的守卫（ISSUE #378），
 *   专门用来不误杀 (2)。
 *
 * ADR §14 D1 第二刀之后 (2) 这一类**不复存在**：提交方只往库里写一行 `QUEUED`，领取
 *   是单语句原子翻 `RUNNING`（`claimNextQueued`），唯一提交实现是 `executeViaComfyCli`
 *   （`executor-ws` 的直连 `/prompt` 已无调用方）。于是「`QUEUED` 且无 `promptId`」
 *   只剩一个意思：**还没被领**——等槽（`MAX_CONCURRENCY=1`）、等本片宿主起来、或等
 *   ComfyUI 起来（就绪门控），三种都是健康的等待态，归领取循环负责。按片判死反而会
 *   主动伤人：实测宿主的 boot 首扫排在领取循环第一拍之前（第一拍最早 1.5s、还要过
 *   WebSocket OPEN 门控），一行 48s 的遗留 `QUEUED` 在新宿主 boot 后 1.4s 就被判成
 *   「请重新执行」，而同批 boot 诊断数出的正是 `hostShardQueued=1`。
 *
 * 本刀的用户可见性代价要写清：没有活宿主时，排队行不再被本条判死，「它在等什么」由
 *   状态栏的排队数与行上的「⏳ 等待 ComfyUI WebSocket 连接就绪…」来说（那行会被领取
 *   时的日志缓冲重开抹掉，另记 ISSUE #1206），而不是靠 30s 后一个 `FAILED` 兜底。
 *   这条代价后来在 #4604 收口：本文件第三条 sweeper（`reapDeadHostQueuedTasks`）
 *   按**宿主心跳**判活，心跳停了才代宿主把本片排队行落成 FAILED——健康等待依旧
 *   不判死，判死的只剩「确认没有活宿主」的那一批。
 *
 * 下方那道「判死前的外部证据」守卫原样保留：它约束的是任何一次误杀，与归属无关。
 */
export const REAPER_MS = 30_000;
export const STALE_MS = 30_000; // 过老且**无主**的 QUEUED 行才算死信（判据见上方块）
/* RUNNING 回收器：一个任务**确实**到了 ComfyUI（promptId 已写），
 *  但它的内存执行器丢了（dev 冷重启、崩溃），就会永远卡在 RUNNING ——
 *  心跳只重新驱动内存队列。ComfyUI 的 /queue 对内存状态也一无所知，
 *  于是我们直接问 ComfyUI 要结论：
 *    • /history/{promptId} 有条目 → 判成功（若是 execution_error 则 FAILED）。
 *      成功**走 executor 的完成路径**把产物从 ComfyUI 拉回本地落库（#4607）——
 *      只写状态会让恢复侧读到「成功但无产物」，用户只能整镜重来。
 *    • 404 → ComfyUI 从没见过它（ComfyUI 也重启了，或 prompt 被上游拒了）
 *      → 标成 FAILED 孤儿。
 *    • 还在 /queue 里 → 它确实在跑，放过，下一轮再看。
 *    • 网络错误 → 放过，下一轮再看。
 *  首次检查放在 60s：给 ComfyUI 留出确认一次快速出图的时间；
 *  回收节拍是 30s，所以长视频会在 ComfyUI 完成后不久对上账。
 *  finishes. */
export const RUNNING_STALE_MS = 60_000;
export const RUNNING_TICK_CAP = 5;

/** RUNNING 对账的年龄门槛：注入优先，缺省 60s（常量仍是唯一默认值）。 */
export function reaperRunningStaleMs(): number {
  return depsOverride.runningStaleMs ?? RUNNING_STALE_MS;
}

/* HMR 修正：Next.js HMR 下执行器模块会被重新求值，
 *  因此只在模块作用域放一个 `let reaperHandle` 的话，每次热重载都会被重置成 null，
 *  然后新建一个 setInterval。多个定时器会并发跑 reapStaleQueuedTasks() ——
 *  而 findMany → update 不是原子的，同一个 QUEUED 任务会被记 2~3 次
 *  （现场是同一任务的三条失败原因、相隔 7s 递增）。
 *  因此把 handle 与在途守卫**都**挂在 globalThis 上：
 *  无论热重载多少次，每个进程里只有一个回收器。 */
/**
 * 挂在 globalThis 上的回收器骨架（句柄 + 在途守卫 + 两轮观察登记处）。
 *
 * **导出**这一枚：它是下面 `reaperState` 的实际类型，而 `reaperState` 是导出的 ——
 * 类型不导出时 typedoc 只能报「引用了但没收进文档」，API 文档自检跟着红
 * （ISSUE #6542，每日档「API 文档生成与自检」那一步的两条 warning 之一）。
 */
export type ReaperGlobal = {
  handle: ReturnType<typeof setInterval> | null;
  /** 「这一轮见到 RUNNING 且无 promptId」的登记处，下一轮仍在才判孤儿（见
   *  `reapStaleRunningTasks` 的两轮观察）。全局名从 v1 升到 v2：HMR 期间残留的
   *  旧对象没有这个字段，`??=` 不会补，判据会静默失效。 */
  noPromptSeen: Set<string>;
  reaping: Set<string>;
};

declare global {
  var comfyReaperV2: ReaperGlobal | undefined;
}

export const reaperState: ReaperGlobal = (globalThis.comfyReaperV2 ??= {
  handle: null,
  reaping: new Set(),
  noPromptSeen: new Set(),
});
/**
 * 纯内存的认领检查：`taskId` 是否仍被**当前** dev server 进程持有
 *  （相对于冷重启留下的真孤儿）。
 * 重启）？QUEUED 任务完全可能健康地在飞、还没有写下 promptId ——
 * raw UI 格式那条路径（@see executeViaComfyCli）要等 spawn 出来的
 * comfy-cli 进程回传 `prompt_id` 才会调 `markRunning`。在这个（可能超过
 * STALE_MS 的）窗口里，DB 行仍是 `QUEUED, promptId=null`，
 * 天真的回收器就会把它错杀。
 *
 * 判据信号，从最便宜的排起：
 *   (a) 本进程已领走它（`pendingDispatch`，§14 D1 第二刀后取代原来的内存队列）；
 *   (b) 有 comfy-cli 子进程在驱动它（cliProcs）→ raw 路径在飞，
 *       promptId 还没回传；
 *   (c) executedWorkflow 已有记录 → raw 路径已经起步。
 * 真正的孤儿（冷重启抹掉了内存执行器）这三个信号一个都没有。
 * 与 RUNNING 回收器的 `promptToTask` 守卫一致。
 */
export function isTaskClaimedInProcess(
  s: Pick<RunnerState, "pendingDispatch" | "executedWorkflow" | "settled">,
  hasCliProc: (taskId: string) => boolean,
  taskId: string,
): boolean {
  return (
    /* 本进程领走了它、还没交出子进程（或已交出但还没收口）——原来这一路读的是
     * 内存队列 `s.queue`，那条队列已随 §14 D1 第二刀删除。 */
    s.pendingDispatch.has(taskId) ||
    hasCliProc(taskId) ||
    s.executedWorkflow.has(taskId) ||
    /* `settled` 是 reaper 与正常执行路径共享的「终态已认领」集合
     *  (@see claimSettle)。命中的任务已被本进程的 executor/看门狗收口，
     *  或已被上一次 reaper tick 收口——两种情况下都不该再被回收，否则
     *  同一个任务会被写两次终态（一条原因进 SSE、另一条进 DB / 应用日志），
     *  用户在「执行日志」与「应用日志」看到互相矛盾的两个失败原因。 */
    s.settled.has(taskId)
  );
}

/* reaper 与正常执行路径（executor / 看门狗）必须共享同一套「终态认领」语义。
 *  executor 侧用 `claimSettle()`（s.settled + 清看门狗定时器）。这里刻意不再
 *  从 executor-ws 反向 import —— 那会给 enqueue → reaper → executor-ws 这条
 *  既有单向链加上回边，纯粹为了一个 3 行的判断不值得。语义逐字对齐：
 *  已在 settled → 认领失败；否则加入 settled 并清掉看门狗定时器。
 *
 *  为什么必须共享：reaper 判 FAILED 与 executor 判 SUCCEEDED/FAILED 是两个
 *  独立写入者。若双方对同一 taskId 各写一次，面板先读到 reaper 的原因
 *  （死信行那句「没有任何执行宿主会领它」），随后 DB / 应用日志又被 executor 的原因覆盖
 *  （「未找到生成结果」），用户就会看到「执行日志」与「应用日志」互相矛盾——
 *  这正是本次要修的跨次运行失败原因不一致。加锁后谁先认领谁赢，两处一致。 */
export function claimTerminal(taskId: string): boolean {
  const s = state();
  if (s.settled.has(taskId)) {
    return false;
  }
  s.settled.add(taskId);
  const t = s.timers.get(taskId);
  if (t) {
    clearTimeout(t);
  }
  s.timers.delete(taskId);
  return true;
}

/** 从 ComfyUI /queue 回执里取 `queue_running` / `queue_pending` 的条目：
 *  外部 JSON 不可全信，非对象元素按缺失丢弃。 */
export function queueEntries(
  payload: unknown,
  key: "queue_running" | "queue_pending",
): Array<Record<string, unknown>> {
  if (!isRecord(payload)) {
    return [];
  }
  const list = payload[key];
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(isRecord);
}

/** 外部证据探针：ComfyUI 侧此刻是否仍有「在飞的工作流」。
 *
 *  纯「进程内记忆」不足以判死一个 QUEUED 孤儿：raw 路径的 comfy-cli 子进程
 *  是独立进程，dev server 重启后新进程既无队列项、也无 cliProcs 句柄、
 *  executedWorkflow 也随内存一起丢了——三个信号全空，但 ComfyUI 其实正在执行。
 *  这里换一个**跨进程**的判据：问 ComfyUI 自己。
 *
 *  返回值语义（保守优先，只区分「有证据在飞」与「无证据」）：
 *    • true  → 在飞任务的**精确**命中（/queue 的 prompt_id 对得上本次执行
 *      已落库的 promptId），或 /queue 里有任何排队项（本应用 MAX_CONCURRENCY=1，
 *      队列非空即说明本应用有任务在跑）。
 *    • false → ComfyUI 明确回答「队列空，且最近一条历史也不是本次执行」→
 *      可以判孤儿。
 *    • null  → 探测失败（网络抖动 / ComfyUI 未运行）：**证据不足**，不回收。
 *
 *  判据取「队列非空」而不是「历史非空」：/history 会保留**全部**历史条目且
 *  无时间过滤，只要 ComfyUI 跑过一次生成，「历史非空」就恒为真——那等于永不
 *  回收，孤儿会永久卡在 QUEUED。因此历史只用于**精确匹配**：若最近一条历史的
 *  prompt_id 恰好等于本任务已落库的 promptId（QUEUED 行通常为 null，故这里
 *  几乎只对「刚写库就被判死」的竞态兜底），才判 true。
 *
 *  单独作为一次 tick 的探测（调用方每个 tick 只调一次，不按行重复请求）。 */
export async function comfyHasActiveWorkflow(hintPromptId: string | null): Promise<boolean | null> {
  try {
    const base = await resolveComfyBase();
    const q = await safeFetch(`${base}/queue`, {
      signal: AbortSignal.timeout(3000),
      scenario: "llm-upstream",
    });
    if (!q.ok) {
      return null;
    }
    const qd: unknown = await q.json();
    const all = [...queueEntries(qd, "queue_running"), ...queueEntries(qd, "queue_pending")];
    /* 队列非空 → 本应用（MAX_CONCURRENCY=1）必有任务在跑。raw 路径由 comfy-cli
     *  提交，/queue 条目的 extra_data.client_id 是 cli 自生成的 id（应用不指定
     *  `--client-id`，见 executor-cli.ts 的 buildComfyCliRunArgs 注释），任务号
     *  要经 prompt_id 反查；但本判据刻意保持保守（队列非空一律不杀），
     *  不按 client_id 细分。 */
    if (all.length > 0) {
      return true;
    }
    if (hintPromptId === null) {
      return false;
    }
    /* 队列空但有 promptId 线索：只有「最近一条历史确实是本次 prompt」才算
     *  在飞（任务刚收尾的竞态窗口），否则视为已死。 */
    const h = await safeFetch(`${base}/history?max_items=1`, {
      signal: AbortSignal.timeout(3000),
      scenario: "llm-upstream",
    });
    if (!h.ok) {
      return null;
    }
    const hd: unknown = await h.json();
    return isRecord(hd) && Object.hasOwn(hd, hintPromptId);
  } catch {
    /* 网络错误 / 超时：证据不足。 */
    return null;
  }
}

/** 导出以便判决矩阵被直接测试（ISSUE #315）：两条 sweeper 的规则是本模块
 *  唯一的价值，30s 定时器只是它们的调用者。生产调用方不变。 */
