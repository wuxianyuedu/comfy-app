// RUNNING 侧的对账 sweeper：一个任务确实到了 ComfyUI（promptId 已写），
// 但内存执行器丢了（dev 冷重启 / 崩溃），就会永远卡在 RUNNING。
//
// 从 `reaper.ts` 拆出来的（那条文件顶到 800 行量级，规范要求每次改动往小里走）。
// 地基（注入接缝 / 常量 / 状态 / 认领判据）在 `./reaper-core`；本文件是这一条 sweeper
// 与它的零件：主循环只分派，两行各自的处理在下面（嵌套深度跟着降下来）。

import { isRecord } from "~/lib/is-record";
import { sqliteAwareErrorText } from "~/lib/sqlite-error";
import { logger } from "~/lib/core/logger";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { resolveComfyBase } from "./client";
import { cliProcs } from "./executor-cli";
import { complete } from "./executor-finalize";
import {
  claimFinalize,
  forgetTaskClaimEntirely,
  log,
  persistLogs,
  releaseDispatchSlot,
  state,
  type RunnerState,
} from "./runner-state";
import {
  claimTerminal,
  isTaskClaimedInProcess,
  queueEntries,
  reaperOwner,
  reaperState,
  resolveTaskRepo,
  RUNNING_STALE_MS,
  RUNNING_TICK_CAP,
  type TaskRepoForReaper,
} from "./reaper-core";

export async function reapStaleRunningTasks(): Promise<void> {
  const taskRepository = await resolveTaskRepo();
  if (!taskRepository) {
    return;
  }
  const owner = reaperOwner();
  try {
    const cutoff = new Date(Date.now() - RUNNING_STALE_MS);
    const stale = await taskRepository.listStaleRunning(cutoff, RUNNING_TICK_CAP, owner);
    if (stale.length === 0) {
      return;
    }
    const base = await resolveComfyBase();
    const s = state();
    /* 本轮见到的「RUNNING 且无 promptId」行；循环结束后整体替换登记表。 */
    const noPromptThisRound = new Set<string>();

    for (const t of stale) {
      const promptId = t.promptId;
      if (promptId === null) {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await handleNoPromptIdRow(t, taskRepository, s, noPromptThisRound);
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await handleRunningRow({ ...t, promptId }, base, taskRepository, s);
    }
    /* 登记表整体换成本轮的结果：拿到 promptId 或已离开 RUNNING 的行不必再占着
     * 「等下一轮」的资格，否则它们会在很久以后被一次无关的登记误判。 */
    reaperState.noPromptSeen = noPromptThisRound;
    logger.warn(
      `[comfyui] reaper(running): checked ${stale.length} stale RUNNING task(s) (older than ${RUNNING_STALE_MS / 1000}s)`,
    );
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "reapStaleRunningTasks 失败")}`);
  }
}

/**
 * 「RUNNING 但还没有 promptId」的那一行（ISSUE #1184 那一族）。
 *
 * 本进程还认领它（内存队列 / cli 句柄 / 已起步）⇒ 正常执行中，不插手；「刚领取、
 * 还没 spawn comfy-cli」长得一模一样，所以**连续两轮**无人认领才判死。
 * 抽成函数只为降嵌套（`max-depth`）；判据与文案逐字照搬拆分前那段循环体。
 */
async function handleNoPromptIdRow(
  t: { createdAt: Date; id: string; promptId: string | null },
  taskRepository: TaskRepoForReaper,
  s: Pick<RunnerState, "pendingDispatch" | "executedWorkflow" | "settled">,
  noPromptThisRound: Set<string>,
): Promise<void> {
  if (t.promptId === null) {
    /* ISSUE #1184：这一族行以前被 SQL 的 `promptId IS NOT NULL` 直接挡在
     * 两条 sweeper 之外 —— 宿主在那段窗口崩溃就永久卡「生成中」。
     * 本进程还认领它（内存队列 / cli 句柄 / 已起步）= 正常执行中，不插手。 */
    if (isTaskClaimedInProcess(s, (id) => cliProcs.has(id), t.id)) {
      return;
    }
    /* 「刚领取、还没来得及 spawn comfy-cli」的行长得一模一样，所以要**连续
     * 两轮**都见到才判孤儿：两轮之间隔 REAPER_MS(30s)，而
     * `claimNextQueued → enqueueJob` 落内存足迹是亚秒级，中间窗口不会被误杀。 */
    noPromptThisRound.add(t.id);
    if (!reaperState.noPromptSeen.has(t.id)) {
      log(
        t.id,
        "warn",
        "任务处于 RUNNING 但还没有 prompt_id 回传，本轮先登记；下一轮仍无人认领才判孤儿",
      );
      return;
    }
    reaperState.noPromptSeen.delete(t.id);
    if (reaperState.reaping.has(t.id)) {
      return;
    }
    reaperState.reaping.add(t.id);
    try {
      const ageSec = Math.round((Date.now() - t.createdAt.getTime()) / 1000);
      if (!claimTerminal(t.id)) {
        return;
      }
      const reason = `任务被领取后 ${ageSec}s 仍未回传 prompt_id，且连续两轮都无人认领它（执行宿主可能已崩溃）— 请重新执行`;
      if (!(await finalizeNoPromptId(taskRepository, t.id, reason))) {
        return;
      }
      await persistLogs(t.id);
      /* 本进程若正握着这一条在飞，收口后必须归还槽位——否则一条被回收的死任务
       * 会把并发额度永久占住，领取循环从此不再往前走（内存队列时代这处只减计数器，
       * 泄漏面相同）。归还后靠 2s 的领取节拍继续推进，这里不额外 kick。 */
      releaseDispatchSlot(t.id);
    } finally {
      reaperState.reaping.delete(t.id);
    }
    return;
  }
}

/**
 * 「已有 promptId 的 RUNNING 孤儿」那一行：先判本进程是否仍在监控它，再去 ComfyUI 对账。
 *
 * 判决由 `historyVerdict` 给（三档），这里只按判决收口：成功走 `complete` 恢复产物、
 * 失败落 FAILED、未知记 warn 下一轮重试。
 */
async function handleRunningRow(
  t: { createdAt: Date; id: string; promptId: string },
  base: string,
  taskRepository: TaskRepoForReaper,
  s: RunnerState,
): Promise<void> {
  if (reaperState.reaping.has(t.id)) {
    return;
  }
  /* 若该 prompt 仍被当前 dev server 进程的 in-memory runner 监控
   * （comfy-cli / WS 正在等待结果，`promptToTask` 中仍有映射），说明
   * 进程并未真正重启、任务仍在正常执行，reaper 不应插手 —— 正常监控
   * 路径会负责收口。只有 dev server 真正冷重启（内存状态丢失、无人再
   * 认领该 prompt）时才交给本 reaper 对账，避免误判正在执行的任务为
   * FAILED orphan。 */
  if (s.promptToTask.get(t.promptId) === t.id) {
    return;
  }
  reaperState.reaping.add(t.id);
  try {
    const { verdict, reason } = await historyVerdict(base, t.promptId);
    if (verdict === "unknown") {
      log(t.id, "warn", `reaper(running): ${reason}`);
      return;
    }
    if (verdict === "succeeded") {
      /* 终态已被本进程认领 / 落库 → 跳过，不做无谓的产物下载
       *  （与下方失败路径的两把锁同一语义，只是这里只读不抢 ——
       *  抢了会让 completeInner 的 claimFinalize 拿不到而静默跳过写库）。 */
      if (terminalAlreadySettled(s, t.id)) {
        log(t.id, "warn", "reaper(running) 跳过：任务终态已落库（不覆盖已有结果）");
        return;
      }
      /* #4607：对账判成功 ≠ 只写状态。复用 executor 的完成入口
       *  （complete → completeInner：拉 /history → 收集产物 → getView
       *  下载落盘 → finalizeSuccessWithImages 同事务写产物行），把产物从
       *  ComfyUI 输出目录拿回来 —— 否则恢复侧读到「SUCCEEDED 但无产物」
       *  只能提示用户整镜重来，而产物明明就在。complete 自带
       *  claimSettle / claimFinalize 两把一次性锁与「恢复失败 →
       *  finalizeFailure」的兜底：下载失败时任务落 FAILED 并带真实原因，
       *  而不是挂着一个无产物的 SUCCEEDED。 */
      log(t.id, "info", `reaper(running): 对账判定成功，恢复产物下载（promptId=${t.promptId}）`);
      await complete(t.id, t.promptId);
      /* 与下方失败路径同款的在飞记账归还：complete 的成功分支不归还
       *  （正常执行流里槽位归领取循环管），对账恢复这里补一次（幂等）。 */
      releaseDispatchSlot(t.id);
      return;
    }
    /* 与 QUEUED reaper 同一把锁：执行路径若已认领终态就跳过，
     *  保证「执行日志」与「应用日志 / DB」里的失败原因出自同一次收口。 */
    if (!claimTerminal(t.id)) {
      log(t.id, "warn", "reaper(running) 跳过：任务终态已被本进程认领");
      return;
    }
    if (!claimFinalize(t.id)) {
      log(t.id, "warn", "reaper(running) 跳过：任务终态已落库");
      return;
    }
    /* 走到这里只剩 FAILED 判决（unknown 已跳过、succeeded 已走 complete 恢复）。 */
    const finalStatus = "FAILED";
    log(t.id, "error", reason);
    if (!(await finalizeVerdictFailure(taskRepository, t.id, finalStatus, reason))) {
      return;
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

/** 终态是否已被本进程认领 / 落库（成功路径只读不抢）。 */
function terminalAlreadySettled(
  s: Pick<RunnerState, "settled" | "finalized">,
  taskId: string,
): boolean {
  return s.settled.has(taskId) || s.finalized.has(taskId);
}

/** 无 promptId 行的收口：写成功 → 继续走 persistLogs；写失败 → 归还认领、跳过本轮。 */
async function finalizeNoPromptId(
  taskRepository: TaskRepoForReaper,
  taskId: string,
  reason: string,
): Promise<boolean> {
  try {
    const outcome = await taskRepository.finalizeFailure(taskId, reason);
    if (outcome !== "written") {
      logger.warn(`[comfyui] reaper: 跳过无 promptId 行的收口 ${taskId}（${outcome}）`);
    }
    return true;
  } catch (error) {
    /* 写库失败：归还一次性锁，下一 tick 重来——否则任务永久卡 RUNNING（ISSUE #3865）。 */
    forgetTaskClaimEntirely(taskId);
    logger.warn(
      `[comfyui] ${sqliteAwareErrorText(error, `reaper 收口 ${taskId} 失败（已归还认领，下一轮重试）`)}`,
    );
    return false;
  }
}

/** 对账判死的收口；写失败同样归还认领（理由同上）。 */
async function finalizeVerdictFailure(
  taskRepository: TaskRepoForReaper,
  taskId: string,
  finalStatus: "FAILED",
  reason: string,
): Promise<boolean> {
  try {
    const outcome = await taskRepository.finalizeFromReaper(taskId, finalStatus, reason);
    if (outcome !== "written") {
      logger.warn(`[comfyui] reaper: 跳过对账收口 ${taskId}（${outcome}），终态已由执行方落定`);
    }
    return true;
  } catch (error) {
    /* 写库失败：归还一次性锁，下一 tick 重来——否则任务永久卡死（ISSUE #3865）。 */
    forgetTaskClaimEntirely(taskId);
    logger.warn(
      `[comfyui] ${sqliteAwareErrorText(error, `reaper 对账收口 ${taskId} 失败（已归还认领，下一轮重试）`)}`,
    );
    return false;
  }
}

/**
 * 一个 RUNNING 孤儿的对账判决：去 ComfyUI `/history` 查它，必要时与 `/queue` 交叉核对。
 *
 * 三档：`failed`（明确判死）/ `succeeded`（有条目且没报错）/ `unknown`（证据不足，下次重试）。
 * 抽成函数只为降嵌套；文案与判据逐字照搬拆分前内联的那段。
 */
async function historyVerdict(
  base: string,
  promptId: string,
): Promise<{ reason: string; verdict: "failed" | "succeeded" | "unknown" }> {
  const url = `${base}/history/${encodeURIComponent(promptId)}`;
  try {
    const r = await safeFetch(url, {
      signal: AbortSignal.timeout(5000),
      scenario: "llm-upstream",
    });
    if (r.status === 200) {
      const data: unknown = await r.json();
      return await verdictFromHistory(base, promptId, data);
    }
    if (r.status === 404) {
      return {
        reason: `dev server 重启后无人在监控，ComfyUI 已无此 prompt (${promptId}) 的历史 — 请重新执行`,
        verdict: "failed",
      };
    }
    return { reason: `ComfyUI /history 返回 ${r.status} — 下次重试`, verdict: "unknown" };
  } catch (error) {
    return {
      reason: `ComfyUI 不可达：${error instanceof Error ? error.message : "network"} — 下次重试`,
      verdict: "unknown",
    };
  }
}

/** `/history` 的 200 回执 → 判决（有条目看 errored；没条目转 `/queue` 交叉核对）。 */
async function verdictFromHistory(
  base: string,
  promptId: string,
  data: unknown,
): Promise<{ reason: string; verdict: "failed" | "succeeded" | "unknown" }> {
  const rawEntry = isRecord(data) ? data[promptId] : undefined;
  const entry = isRecord(rawEntry) ? rawEntry : undefined;
  if (!entry) {
    return await verdictWhenMissing(base, promptId);
  }
  const status = entry.status;
  const errorField = entry.error;
  const errMsg =
    isRecord(errorField) && typeof errorField.message === "string" ? errorField.message : undefined;
  if ((isRecord(status) && status.errored) || errMsg) {
    return {
      reason: `ComfyUI execution_error: ${errMsg ?? "未知原因"} (promptId=${promptId})`,
      verdict: "failed",
    };
  }
  return {
    reason: `已完成 · 输出见 ComfyUI /history/${promptId}（dev server 重启后由 reaper 对账恢复）`,
    verdict: "succeeded",
  };
}

/**
 * 200 + 没有条目：ComfyUI 对未知 prompt **不会**回 404（它返回 `{}`）。
 *
 * 可能是 (a) prompt 还在处理（稍后会出现），也可能是 (b) ComfyUI 从没见过它（孤儿）。
 * 与 /queue 交叉核对：两个队列都没有它，等于丢了 → FAILED。
 */
async function verdictWhenMissing(
  base: string,
  promptId: string,
): Promise<{ reason: string; verdict: "failed" | "unknown" }> {
  const inQueue = await promptStillQueued(base, promptId);
  if (inQueue) {
    return { reason: `ComfyUI /history 无条目但 /queue 仍在排队 — 下次重试`, verdict: "unknown" };
  }
  return {
    reason: `dev server 重启后无人在监控，ComfyUI /history 与 /queue 均无此 prompt (${promptId}) — 请重新执行`,
    verdict: "failed",
  };
}

/** 这个 prompt 此刻是否还在 ComfyUI 的队列里（探测失败按「不在」处理，与拆分前一致）。 */
async function promptStillQueued(base: string, promptId: string): Promise<boolean> {
  try {
    const q = await safeFetch(`${base}/queue`, {
      signal: AbortSignal.timeout(3000),
      scenario: "llm-upstream",
    });
    if (!q.ok) {
      return false;
    }
    const qd: unknown = await q.json();
    const all = [...queueEntries(qd, "queue_running"), ...queueEntries(qd, "queue_pending")];
    return all.some((row) => row.prompt_id === promptId);
  } catch {
    /* 队列探测失败 —— 落到「未知」分支 */
    return false;
  }
}
