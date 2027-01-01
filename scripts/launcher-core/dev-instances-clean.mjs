/* sequential-await: 进程回收按步串行（逐个 PID 验归属 → 派发回收 → 回读），并发会打乱回收顺序 */
/**
 * 开发实例的**孤儿清理**：判据 + 动作分开（`planInstanceClean` 纯判定 /
 * `reapInstanceTargets` 执行），`pnpm dev:clean` 与编排器启动时的自清共用这一份。
 *
 * ## 三条安全线（这个模块的全部要点）
 *
 *   · **只收孤儿**：编排器 PID 已死，或心跳陈旧超过宽限（`ORPHAN_GRACE_MS`）。
 *     心跳还新鲜的活会话要 `--all` 显式点名，默认不碰 —— 停在别人正在用的实例上
 *     等于把人正在跑的编译打断。
 *   · **动手前复核归属**：记录里的 PID 只说明「上次是它」，不说明「现在这个号还是它」
 *     （PID 复用）。逐个读回命令行并核 `isAppInstanceCmdline`（命令行归属本检出 +
 *     应用进程形态：编排器 / dev / start / next）才回收 —— 与总览同一套严格判据，
 *     跨分支不误杀，带检出路径的 `rg.exe`、编辑器等非应用进程也不误杀。
 *   · **回收只走 `kill-process-tree`**（`port-reap.mjs` 的 `reapProcessTree`，硬规则 3
 *     的唯一出口）；这里不出现 `taskkill` / `process.kill` / 按进程名泛匹配。
 */
import {
  ORPHAN_GRACE_MS,
  clearInstanceRecord,
  planOrphanTargets,
} from "../dev-launcher-session.mjs";
import { isAppInstanceCmdline } from "./port-collision.mjs";
import { reapProcessTree } from "./port-reap.mjs";
import { isWindows, processCommandLines, processTable } from "./procs.mjs";

/** 一条可清理的目标。
 *  @typedef {{ root: string, reason: string, pids: number[], live: boolean }} CleanTarget */
/** 一份清理计划。
 *  @typedef {{ targets: CleanTarget[], skipped: Array<{ root: string, reason: string }> }} CleanPlan */

/** 清理计划 = 唯一的孤儿判据（`planOrphanTargets`）+ 本模块的 `live` 标记。
 *
 *  判据本体住在 `dev-launcher-session.mjs`（`pnpm dev:clean` 与编排器启动自清共用那一份，
 *  这里**不**另写第二套「什么算孤儿」）。
 *
 * @param {import("./dev-instances.mjs").InstanceReading[]} instances
 * @param {{ root?: string, all?: boolean, graceMs?: number }} [options]
 * @returns {CleanPlan}
 */
export function planInstanceClean(
  instances,
  { root, all = false, graceMs = ORPHAN_GRACE_MS } = {},
) {
  return planOrphanTargets(instances, {
    ...(root === undefined ? {} : { root }),
    all,
    graceMs,
  });
}

/**
 * 执行清理：逐个 PID 复核归属 → 转 `kill-process-tree` 回收 → 回读确认。
 *
 * @param {CleanTarget[]} targets
 * @param {{ reap?: (options: { pid: number, detached: boolean, force: boolean }) => Promise<{ ok: boolean, via: string }>,
 *           readCommandLines?: (pids: number[]) => Promise<Map<number, string>>,
 *           readTable?: () => Promise<Array<{ pid: number }>>,
 *           clearRecord?: (root: string) => void,
 *           log?: (line: string) => void }} [options]
 * @returns {Promise<{ reaped: number, skippedForeign: number, failed: number, targets: number }>}
 */
export async function reapInstanceTargets(
  targets,
  {
    reap = reapProcessTree,
    readCommandLines = processCommandLines,
    readTable = processTable,
    clearRecord = clearInstanceRecord,
    log = () => {},
  } = {},
) {
  let reaped = 0;
  let skippedForeign = 0;
  let failed = 0;
  for (const target of targets) {
    /** @type {Map<number, string>} */
    let commandLines;
    try {
      commandLines = await readCommandLines(target.pids);
    } catch (error) {
      failed += target.pids.length;
      log(
        `  ${target.root}：命令行没量到（${error instanceof Error ? error.message : String(error)}）⇒ 保守跳过`,
      );
      continue;
    }
    /** @type {number[]} */
    const owned = [];
    for (const pid of target.pids) {
      if (!isAppInstanceCmdline(commandLines.get(pid) ?? "", target.root)) {
        skippedForeign += 1;
        log(
          `  ${target.root}：PID ${pid} 的命令行验不出本检出应用进程归属（PID 复用？）⇒ 跳过不杀`,
        );
        continue;
      }
      owned.push(pid);
    }
    let killed = 0;
    for (const pid of owned) {
      try {
        const result = await reap({ pid, detached: !isWindows(), force: true });
        if (result.ok) {
          killed += 1;
        } else {
          failed += 1;
        }
        log(`  ${target.root}：回收 PID ${pid} → ${result.via}`);
      } catch (error) {
        failed += 1;
        log(
          `  ${target.root}：回收 PID ${pid} 失败（${error instanceof Error ? error.message : String(error)}）`,
        );
      }
    }
    reaped += killed;
    /* 回读：杀完还在就是没落 —— 不许把「发了命令」当成「收干净了」。 */
    /** @type {Set<number> | null} */
    let alive = null;
    try {
      alive = new Set((await readTable()).map((row) => row.pid));
    } catch {
      /* 回读没跑起来：按「没量到」处理，不记成成功也不额外判失败。 */
    }
    const left = alive === null ? [] : owned.filter((pid) => alive.has(pid));
    if (left.length > 0) {
      log(`  ${target.root}：回读仍有 ${left.join(", ")} 在跑 ⇒ 不记已回收`);
      failed += 1;
      reaped -= left.length;
    } else if (killed > 0 && owned.length === target.pids.length) {
      clearRecord(target.root);
    }
  }
  return { reaped, skippedForeign, failed, targets: targets.length };
}

/**
 * 现算一份「可清理目标」（编排器启动自清 / CLI 共用）。
 * @param {import("./dev-instances.mjs").InstancesReading} reading
 * @param {{ root?: string, all?: boolean, graceMs?: number }} [options]
 * @returns {CleanPlan}
 */
export function cleanPlanFromReading(reading, options = {}) {
  return planInstanceClean(reading.instances, options);
}
