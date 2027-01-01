/* sequential-await: 逐批读清单与逐批删要顺序落盘，失败计数要准 */
/**
 * 回收站的**自动清理与读数出口**（过期 / 超额淘汰 + 常驻循环 + 状态读数）。
 *
 * 为什么与 `trash-store.server` 分两份：那一份是「一次删除 / 一次恢复」的磁盘动作，
 * 这一份是「什么时候把旧批次收掉、界面看什么」。判据不重复 —— 淘汰名单由
 * `~/lib/trash/trash-spec` 的 `selectEvictions` 算，这一份只执行与记账。
 */
import "server-only";

import {
  currentTrashPolicy,
  listTrashBatches,
  purgeTrashBatch,
  readTrashManifest,
} from "./trash-store.server";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { selectEvictions, trashUsageOf } from "./trash-spec";
import type { TrashBatchSummary, TrashEntry, TrashPolicy } from "./trash-spec";
import { lastTrashCleanReport, noteTrashCleanReport } from "./trash-report.server";
import type { TrashCleanReport } from "./trash-report.server";

/** 自动清理循环的间隔：多久检查一次过期 / 超额。 */
export const TRASH_CLEAN_INTERVAL_MS = 60 * 60 * 1000;

export type { TrashCleanReport } from "./trash-report.server";
export { lastTrashCleanReport, resetTrashCleanReportForTests } from "./trash-report.server";

/** 按配额淘汰：过期 → 最旧 → 直到容量与文件数都回到上限内。 */
export async function autoCleanTrash(
  now: Date = new Date(),
  policy: TrashPolicy = currentTrashPolicy(),
): Promise<TrashCleanReport> {
  const batches = await listTrashBatches();
  const sizeOf = new Map(batches.map((batch) => [batch.batchId, batch.sizeBytes]));
  const evictions = selectEvictions(batches, policy, now);
  let removedBytes = 0;
  for (const batchId of evictions) {
    const ok = await purgeTrashBatch(batchId);
    if (ok) {
      removedBytes += sizeOf.get(batchId) ?? 0;
    }
  }
  const report: TrashCleanReport = { at: now.toISOString(), evicted: evictions, removedBytes };
  noteTrashCleanReport(report);
  if (evictions.length > 0) {
    logger.info(
      `[trash] 自动清理 ${String(evictions.length)} 批（过期 / 超额），释放 ${String(removedBytes)} 字节`,
    );
  }
  return report;
}

/** 一条「挂在某一批下」的清单条目（界面要按批展示、点恢复时要用 batchId 定位）。 */
export type TrashListedEntry = TrashEntry & { batchId: string };

/** 回收站现状（设置页与状态接口的唯一读数出口）。 */
export async function trashStatus(): Promise<{
  batches: Array<TrashBatchSummary>;
  entries: Array<TrashListedEntry>;
  lastClean: TrashCleanReport | null;
  policy: TrashPolicy;
  usage: { batchCount: number; bytes: number; fileCount: number };
}> {
  const batches = await listTrashBatches();
  const entries: Array<TrashListedEntry> = [];
  for (const batch of batches) {
    const manifest = await readTrashManifest(batch.batchId);
    if (manifest === null) {
      continue;
    }
    for (const entry of manifest.entries) {
      entries.push({ ...entry, batchId: batch.batchId });
    }
  }
  return {
    batches,
    entries,
    lastClean: lastTrashCleanReport(),
    policy: currentTrashPolicy(),
    usage: trashUsageOf(batches),
  };
}

/** 常驻循环的那一份状态（挂 globalThis：dev 热重载不造第二个定时器）。 */
type TrashLoopState = { timer: ReturnType<typeof setInterval> | null };

function loopState(): TrashLoopState {
  const store = globalThis as typeof globalThis & { comfyTrashCleanLoop?: TrashLoopState };
  return (store.comfyTrashCleanLoop ??= { timer: null });
}

/**
 * 启动回收站的定期自动清理（`src/instrumentation.ts` 的后台分支入口）。
 *
 * 语义：起表即跑一次（启动时把过期批次收掉），之后每小时再跑一次；
 * 定时器失败只记日志、不冒泡（观测 / 自愈网不该拖垮服务）。
 */
export function startTrashAutoClean(): void {
  const state = loopState();
  if (state.timer !== null) {
    return;
  }
  const run = (): void => {
    autoCleanTrash().catch((error: unknown) => {
      logger.warn(errorText(error, "[trash] 自动清理失败"));
    });
  };
  run();
  const timer = setInterval(run, TRASH_CLEAN_INTERVAL_MS);
  /* 定时器不该拖住进程退出（与 event-loop-watch 同一条：unref 过的 interval 仍在，
   * 只是不参与「还有没有活干」的判决）。 */
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  state.timer = timer;
}

/** 测试用：停掉常驻循环（生产路径一次也不调）。 */
export function stopTrashAutoCleanForTests(): void {
  const state = loopState();
  if (state.timer !== null) {
    clearInterval(state.timer);
    state.timer = null;
  }
}
