/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// 孤儿任务回收（reaper），服务于 ComfyUI 执行器。
//
// 从历史的单文件 `runner.ts` 里拆出来的。本模块负责两个 DB 侧的清扫器：
//   • reapStaleQueuedTasks()  —— QUEUED 超过 30s 且没有 promptId → FAILED
//   • reapStaleRunningTasks() —— RUNNING 的孤儿任务，拿 ComfyUI 的
//     /history 与 /queue 对账 → SUCCEEDED / FAILED
// 两条清扫器由**宿主显式起**（ADR §14 D3）：Next 侧 `src/instrumentation.ts`、
// host 侧 `scripts/executor-host.mjs`，各一处 `startReaper()`；模块加载不再有副作用。
// 常驻循环用 globalThis 键兜住，Next.js HMR 因此永远不会造出第二个定时器。

import { sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import { isSchemaReady } from "~/lib/db-schema-ready";
import { fireAndForget } from "~/lib/async/async-action";
import { logger } from "~/lib/core/logger";
import { cliProcs, pruneTempWorkflowFiles } from "./executor-cli";
import { isComfyStarting } from "./lifecycle";
import {
  claimFinalize,
  forgetTaskClaimEntirely,
  log,
  persistLogs,
  releaseDispatchSlot,
  state,
} from "./runner-state";
import { isHostHeartbeatFresh } from "./host-heartbeat";
import {
  claimTerminal,
  comfyHasActiveWorkflow,
  isTaskClaimedInProcess,
  REAPER_MS,
  reaperState,
  resolveTaskRepo,
  STALE_MS,
  type TaskRepoForReaper,
} from "./reaper-core";
import { reapStaleRunningTasks } from "./reaper-running";

/* 公开面原样转出（拆文件不改调用方）：依赖注入接缝在 `./reaper-core`，
 * RUNNING 侧 sweeper 在 `./reaper-running`。 */
export {
  configureReaper,
  isTaskClaimedInProcess,
  loadRealTaskRepo,
  type ReaperDeps,
  type TaskRepoForReaper,
} from "./reaper-core";
export { reapStaleRunningTasks } from "./reaper-running";

/**
 * 死信 QUEUED 行的收口：写成功 → 继续走 persistLogs；写失败 → 归还两把一次性锁、跳过本轮。
 *
 * 抽出来只为降嵌套（`max-depth`）。原来那段注释跟着搬过来：
 * SELECT 与 UPDATE 之间被执行方自己收口了（或归属已变）是**正常的窄竞态**，不是故障，
 * 但要留一行 —— 没有它，「判了却没落库」在日志里是隐身的。写库失败则不归还会让
 * settled/finalized 被空占，`isTaskClaimedInProcess` 恒真、`claimTerminal` 恒败，
 * 任务在本进程存活期内永久卡死（ISSUE #3865）。
 */
async function finalizeDeadLetter(
  taskRepository: TaskRepoForReaper,
  taskId: string,
  reason: string,
): Promise<boolean> {
  try {
    const outcome = await taskRepository.finalizeFailure(taskId, reason);
    if (outcome !== "written") {
      logger.warn(`[comfyui] reaper: 跳过收口 ${taskId}（${outcome}），终态已由执行方落定`);
    }
    return true;
  } catch (error) {
    /* 写库失败（如 SQLITE_BUSY 重试穷尽）：归还一次性锁，下一 tick 重来。 */
    forgetTaskClaimEntirely(taskId);
    logger.warn(
      `[comfyui] ${sqliteAwareErrorText(error, `reaper 收口 ${taskId} 失败（已归还认领，下一轮重试）`)}`,
    );
    return false;
  }
}

/** 死宿主排队行的收口（同 `finalizeDeadLetter` 的形状与理由，只是换了个仓储方法）。 */
async function finalizeDeadHost(
  taskRepository: TaskRepoForReaper,
  taskId: string,
  reason: string,
): Promise<boolean> {
  try {
    const outcome = await taskRepository.finalizeHostQueuedFailure(taskId, reason);
    if (outcome !== "written") {
      logger.warn(`[comfyui] reaper: 跳过死宿主行收口 ${taskId}（${outcome}），终态已由执行方落定`);
    }
    return true;
  } catch (error) {
    /* 写库失败：归还一次性锁，下一 tick 重来（ISSUE #3865 同款）。 */
    forgetTaskClaimEntirely(taskId);
    logger.warn(
      `[comfyui] ${sqliteAwareErrorText(error, `reaper 收口死宿主行 ${taskId} 失败（已归还认领，下一轮重试）`)}`,
    );
    return false;
  }
}

export async function reapStaleQueuedTasks(): Promise<void> {
  // 顶部一次性 resolve：下游 closure 沿用旧名（`taskRepository`），call site 不动。
  const taskRepository = await resolveTaskRepo();
  if (!taskRepository) {
    return;
  }
  try {
    const cutoff = new Date(Date.now() - STALE_MS);
    /* 不再传 `owner`：判据本身就是「不属于任何已知归属片」（ISSUE #1204），带分片
     *  参数会把它伪装成「本片内的孤儿扫描」，而本片内的 `QUEUED` 行归领取循环管。 */
    const stale = await taskRepository.listStaleUnownedQueued(cutoff, 20);
    if (stale.length === 0) {
      return;
    }
    const s = state();
    /* 外部证据每个 tick 只探一次（不按行重复请求：20 行 × 2 次请求 = 40 次）。
     *  探测本身只在「进程内无认领足迹」的行才会被用到，见下方判决。 */
    let comfyEvidence: boolean | null | undefined;
    for (const t of stale) {
      /* 进程内守卫：若另一个（并发的）回收节拍已经认领了这个任务，就跳过 ——
       *  免得重复记 FAILED 日志。DB 的 `status: QUEUED` 查询不是原子的，
       *  同一毫秒内触发的两个节拍可能同时捞到同一行。 */
      if (reaperState.reaping.has(t.id)) {
        continue;
      }
      reaperState.reaping.add(t.id);
      try {
        const ageSec = Math.round((Date.now() - t.createdAt.getTime()) / 1000);
        /* 内存认领守卫：无主行按判据不该有任何宿主领它，但「本进程正握着它」一旦
         *  成立就说明它不是死信（例如刚被写回一个陌生归属），留给执行路径自己收口。
         *  守卫留着的成本是一行判断，省掉的是误杀。 */
        if (isTaskClaimedInProcess(s, (id) => cliProcs.has(id), t.id)) {
          log(
            t.id,
            "warn",
            `任务仍在当前进程的执行链中（已 ${ageSec}s），跳过 reaper 回收——等待 prompt_id 回传`,
          );
          continue;
        }
        /* ComfyUI 正在自动启动（lifecycle 单飞进行中）时暂不回收——
         * 启动可能需要 30-120s，任务会在 WS 连上后正常出队执行。 */
        if (isComfyStarting()) {
          log(
            t.id,
            "warn",
            `任务在队列中等待 ComfyUI 自动启动（已 ${ageSec}s）——启动完成后自动执行`,
          );
          continue;
        }
        /* 最后一道保险：进程内记忆全空不等于任务已死。raw 路径的 comfy-cli
         *  子进程是独立进程，dev server 重启后新进程看不到它，但 ComfyUI
         *  侧的工作流仍在跑。判死前先问 ComfyUI 要外部证据——有活动或探测
         *  失败都视为「证据不足」，本轮跳过，等下一 tick 再对账（见本函数
         *  上方注释 ISSUE #378）。取证放在抢锁**之前**（ISSUE #3865）：证据
         *  不足时不占任何一次性锁，下一 tick 才有可能真的重试。 */
        if (comfyEvidence === undefined) {
          comfyEvidence = await comfyHasActiveWorkflow(null);
        }
        const comfyActive = comfyEvidence;
        if (comfyActive !== false) {
          log(
            t.id,
            "warn",
            comfyActive === true
              ? `ComfyUI 侧仍有正在执行/排队的工作流（已排队 ${ageSec}s）——跳过回收，等待其收口`
              : `无法确认任务是否仍由 ComfyUI 执行（已排队 ${ageSec}s，ComfyUI 不可达）——本轮不回收，稍后重试`,
          );
          continue;
        }
        /* 先抢终态：executor 若同时也在收口这个任务，谁先认领谁赢。
         *  抢不到说明本进程（或上一次 tick）已经判过终态——直接跳过，
         *  避免同一任务写出两个互相矛盾的失败原因。 */
        if (!claimTerminal(t.id)) {
          log(t.id, "warn", `reaper 跳过：任务终态已被本进程认领（已 ${ageSec}s）`);
          continue;
        }
        /* 与 executor 共享「DB 终态一次写入」锁：executor 已经落库过就
         *  不再写第二条原因，保证执行日志 / 应用日志 / DB 三者一致。 */
        if (!claimFinalize(t.id)) {
          log(t.id, "warn", `reaper 跳过：任务终态已落库（已 ${ageSec}s）`);
          continue;
        }
        const reason = `任务在队列里待了 ${ageSec}s 而没有任何执行宿主会领它（claimedBy=「${t.claimedBy}」不是合法归属值，合法值只有 inline / host）— 请核对 COMFY_EXECUTOR 配置后重新执行`;
        log(t.id, "error", reason);
        /*  上面那行 error 日志与下面的终态写入就是用户拿到的全部出口：SSE 自 ADR
         *  §13-3C 起只读库，进程内合成事件那条通道随 §14 D1 退役了。这里也**不**调
         *  kickQueue()——被回收的行已经落终态、不会再被领一次，我们也不希望把一个
         *  未知工作流重新入队。尾部的 persistLogs 把原因行与终态同批落库。 */
        if (!(await finalizeDeadLetter(taskRepository, t.id, reason))) {
          continue;
        }
        await persistLogs(t.id);
        /* 本进程若正握着这一条在飞，收口后必须归还槽位——否则一条被回收的死任务
         * 会把并发额度永久占住，领取循环从此不再往前走（内存队列时代这处只减计数器，
         * 泄漏面相同）。归还后靠 2s 的领取节拍继续推进，这里不额外 kick。 */
        releaseDispatchSlot(t.id);
      } finally {
        reaperState.reaping.delete(t.id);
      }
    }
    if (stale.length > 0) {
      logger.warn(
        `[comfyui] reaper: marked ${stale.length} dead-letter QUEUED task(s) as FAILED (older than ${STALE_MS / 1000}s, no promptId, claimedBy 不属于任何归属片)`,
      );
    }
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "reapStaleQueuedTasks 失败")}`);
  }
}

/* ── DB 侧的「死宿主排队行」兜底回收（ISSUE #4604）──────────────────────
 * #1204 把本片（claimedBy='host'）的排队行从死信判据里放出来（它们通常是健康
 * 等待），代价是「宿主死了行就永久挂着 + 旧提示误导用户去重启 ComfyUI」。本条
 * 把缺口补上：按**宿主心跳**判活——心跳文件（executor-host 每 5s 原子写一笔）在
 * 20s 内见过 = 宿主在，排队是健康等待，不碰；连续两轮读到心跳缺失/损坏/过期
 * （单轮读空可能只是瞬间 IO 抖动）才认定不会再有人领取，代宿主落一条用户可见的
 * FAILED（复用
 * `finalizeHostQueuedFailure` 的窄守卫：只碰 QUEUED+host 的行），任务能被
 * 看见地重跑。与死信那条同一套一次性锁（claimTerminal / reaping / persistLogs），
 * 防止与执行路径写出两个互相矛盾的失败原因。 */
/** 判死前要求的连续「心跳不可用」观察轮数（每轮 = 一个 reaper 周期 30s）。
 *  心跳文件可能恰好被读在写入中途（空文件 / 半截 JSON），或单次 IO 抖动；
 *  单轮读不到不等于宿主已停跳超过 maxAgeMs，必须连续两轮确认才落 FAILED，
 *  过期心跳同样再给一轮宽限。 */
const DEAD_HOST_CONFIRM_ROUNDS = 2;

/** 连续观察到「宿主心跳缺失 / 损坏 / 过期」的轮数（进程内记忆，HMR 重置只会
 *  多等一轮，方向安全）。心跳新鲜时清零。 */
let deadHostUnhealthyRounds = 0;

/** 只给用例用：清空连续观察计数，避免上一条用例的轮数串到下一条。 */
export function resetDeadHostHeartbeatObservation(): void {
  deadHostUnhealthyRounds = 0;
}

/** 导出以便判决被直接测试（与 reapStaleQueuedTasks 同款：规则是本模块的价值）。 */
export async function reapDeadHostQueuedTasks(): Promise<void> {
  const taskRepository = await resolveTaskRepo();
  if (!taskRepository) {
    return;
  }
  try {
    const cutoff = new Date(Date.now() - STALE_MS);
    const stale = await taskRepository.listStaleQueued("host", cutoff, 20);
    if (stale.length === 0) {
      return;
    }
    if (isHostHeartbeatFresh()) {
      deadHostUnhealthyRounds = 0;
      logger.warn(
        `[comfyui] reaper: host 片有 ${stale.length} 行排队超 ${STALE_MS / 1000}s，但宿主心跳仍新鲜 —— 是健康等待，不回收`,
      );
      return;
    }
    deadHostUnhealthyRounds += 1;
    if (deadHostUnhealthyRounds < DEAD_HOST_CONFIRM_ROUNDS) {
      logger.warn(
        `[comfyui] reaper: host 心跳本轮缺失/损坏或已过期（第 ${deadHostUnhealthyRounds}/${DEAD_HOST_CONFIRM_ROUNDS} 轮确认）—— 暂不判死，保留 ${stale.length} 行排队任务等下一轮复核`,
      );
      return;
    }
    deadHostUnhealthyRounds = 0;
    for (const t of stale) {
      if (reaperState.reaping.has(t.id)) {
        continue;
      }
      reaperState.reaping.add(t.id);
      try {
        const ageSec = Math.round((Date.now() - t.createdAt.getTime()) / 1000);
        /* 先抢终态再落库：与执行路径 / 其它 tick 谁先认领谁赢（两条一次性锁的
         * 理由见死信那条，不重复）。 */
        if (!claimTerminal(t.id)) {
          log(t.id, "warn", `reaper 跳过：任务终态已被本进程认领（已排队 ${ageSec}s）`);
          continue;
        }
        if (!claimFinalize(t.id)) {
          log(t.id, "warn", `reaper 跳过：任务终态已落库（已排队 ${ageSec}s）`);
          continue;
        }
        const reason =
          `执行宿主已退出（本行排队 ${ageSec}s、宿主心跳已停止）：不会再有宿主领取它` +
          " —— 请查看宿主日志（log/current/services/executor-host.log）修复宿主后重新执行；" +
          "若本机并未打算用执行宿主，请把 COMFY_EXECUTOR 配回 inline";
        log(t.id, "error", reason);
        if (!(await finalizeDeadHost(taskRepository, t.id, reason))) {
          continue;
        }
        await persistLogs(t.id);
        releaseDispatchSlot(t.id);
      } finally {
        reaperState.reaping.delete(t.id);
      }
    }
    logger.warn(
      `[comfyui] reaper: marked ${stale.length} host-shard QUEUED task(s) as FAILED (host heartbeat stopped, older than ${STALE_MS / 1000}s)`,
    );
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "reapDeadHostQueuedTasks 失败")}`);
  }
}

/* SAFETY: 类型断言已复核 */
/** 拿 ComfyUI 对账 RUNNING 任务。
 *  判决矩阵见 RUNNING_STALE_MS 上方的文件头注释。 */
/** 同上：RUNNING 对账判决矩阵的测试入口。 */

function sweepOnce(): void {
  if (!isSchemaReady()) {
    return;
  }
  void reapStaleQueuedTasks();
  void reapStaleRunningTasks();
  /* 第三条 sweeper 走 fireAndForget（带名字的失败通道）而不是裸 `void`：
   * void-floats 棘轮不许新增悬空 Promise（基线 2 就是上面那两条旧 sweeps）。 */
  fireAndForget(reapDeadHostQueuedTasks(), () => undefined);
  /* 崩溃残留的临时工作流文件按拍兜底清理（#4225）：正常路径在任务收口时已删，
   * 这里只扫「写完与收口之间进程崩掉」的孤儿（按 mtime 留一小时余量）。
   * prune 自吞全部 IO 错误，onError 是不可达的最后一道。 */
  fireAndForget(pruneTempWorkflowFiles(), () => undefined);
}

/**
 * 起孤儿回收的常驻循环。**由宿主显式调用**，模块加载不再有副作用
 * （P3 §5 ADR §14 D3）：Next 侧的调用点只有 `src/instrumentation.ts` 的
 * nodejs 分支一处，host 侧是 `scripts/executor-host.mjs` 注入链之后一处，
 * 两处都由 `tests/reaper-side-effect.test.ts` 钉住。
 *
 * 幂等：`reaperState.handle` 已在就直接返回（dev 的 HMR / 重复调用安全）。
 */
export function startReaper(): void {
  if (reaperState.handle) {
    return;
  } // 跨 HMR 重载的单例
  /* 起表时先跑一次：刚重启的 dev server 便能**立刻**收拾掉上一段生命周期
   * 遗留下的任务，而不是等到 30 秒之后。
   *
   *  守卫：`isSchemaReady()` 只挡「表还没建」——还没跑过 `pnpm db:push` 的
   *  干净检出、以及构建期模块图被加载的那条路径（规范硬规则 16 / ISSUE #489）
   *  上读库会抛 `no such table: task`，浮出来变成构建阶段的错误，把
   *  `pnpm build` 门槛打红，而原因与报错栈里的路由毫无关系。跳过是安全的：
   *  回收是幂等的，每 REAPER_MS 还会再来一轮。
   *
   *  「库坏了」（表存在但查询失败）**不**在这里被吞掉——那种情况继续走
   *  各自的 catch 暴露出来，本判断只挡「表还没建」。 */
  sweepOnce();
  reaperState.handle = setInterval(sweepOnce, REAPER_MS);
  /* `unref()`：回收器是常驻后台职责，不该把 Node 事件循环吊住 ——
   * dev server 关停时能自然退出，而不必等这一轮 30s 间隔走完。
   * 常驻的 HTTP server 仍持有事件循环，unref 不会让进程提前退出。 */
  reaperState.handle.unref();
}

/**
 * 停掉常驻循环 —— **只给用例用**（生产路径没有任何调用点）。
 *
 * 为什么必须有它：`startReaper()` 的状态挂在 `globalThis` 上（HMR 单例，见
 * `ReaperGlobal`），而那是**进程级**的 —— 一份用例文件里 `startReaper()` 之后，
 * 那个 `setInterval` 会活到**整个 worker 进程结束**。它的每一轮都会真去查库，
 * 于是：
 *
 *   · 用例用 `vi.spyOn(repository.taskRepository, …)` 断言「这一轮**不该**被调用」时，
 *     命中的可能是**上一条用例留下的那个实例**（`vi.resetModules()` 换掉的是模块
 *     实例，换不掉已经跑起来的定时器）—— 实测复现：同一文件里前一条先起了 reaper，
 *     后一条的 `expect(spy).not.toHaveBeenCalled()` 当场红成「called 1 times」。
 *   · 挂在负载高的跑法下更隐蔽：越过 30s 才会落地的那一轮，恰好只在慢机上出现
 *     （CI 上表现为 `Test timed out in 30000ms`，而真因与超时无关）。
 *
 * 所以用例的卫生要求是「起了就必须收」——收的那一端此前不存在，这不是用例忘了写，
 * 是**缺地基**（硬规则 24）。幂等：没起过就什么都不做。
 */
export function stopReaper(): void {
  if (!reaperState.handle) {
    return;
  }
  clearInterval(reaperState.handle);
  reaperState.handle = null;
  /* 在途守卫一并清掉：下一个实例不该继承上一轮的「正在回收」标记，
   * 否则它会把那一轮永远不会落地的任务**永久跳过**。 */
  reaperState.reaping.clear();
  reaperState.noPromptSeen.clear();
}
