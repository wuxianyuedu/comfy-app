#!/usr/bin/env node
/* sequential-await: 进程回收按步串行（逐个 PID 验归属 → 派发回收 → 回读），并发会打乱回收顺序 */
/**
 * dev-clean.mjs —— **按归属收掉过期 / 孤儿的开发实例**（`pnpm dev:clean`）。
 *
 * ## 默认只读，动手要显式点名
 *
 *   · 不给旗标 = **只列计划**（哪些检出会被收、为什么、哪些被跳过），一个进程都不碰；
 *   · `--apply` = 真收（执行前逐 PID 复核命令行归属，见 `dev-instances-clean.mjs`）；
 *   · 默认只收**孤儿**（编排器 PID 已死 / 心跳陈旧超过宽限）；活会话要 `--all` 显式点名；
 *   · `--root <路径>` = 只处理某一个检出（等价于对它显式点名，手工启动的未登记实例也纳入）。
 *
 * ## 判据与动作都转调既有实现
 *
 * 归属/孤儿判据在 `launcher-core/dev-instances-clean.mjs`（与编排器启动自清同一份），
 * 回收只走 `kill-process-tree`（硬规则 3 的唯一出口），本入口只做旗标解析与打印。
 *
 * 用法：
 *   pnpm dev:clean                         只列计划（只读）
 *   pnpm dev:clean --apply                 收掉孤儿实例
 *   pnpm dev:clean --root <路径> --apply   只收某个检出（含手工启动的未登记实例）
 *   pnpm dev:clean --all --apply           连活会话一起收（显式点名）
 * 退出码：0 = 计划读完 / 收干净；1 = 有 PID 没收掉；2 = 用法错或探测没跑起来。
 */
import process from "node:process";
import { pathToFileURL } from "node:url";

import { resolveRepoRoot } from "../app-port.mjs";
import { inspectInstances } from "../launcher-core/dev-instances.mjs";
import { planInstanceClean, reapInstanceTargets } from "../launcher-core/dev-instances-clean.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const TAG = "[dev:clean]";
const USAGE =
  "用法：pnpm dev:clean [--apply] [--all] [--root <路径>] [--json]\n" +
  "  默认只读（只列计划）；--apply 才真收；默认只收孤儿，--all / --root 显式点名才动活会话。\n";

/**
 * 解析旗标（拼错一律退 2，不静默回落成「只读」）。
 * @param {string[]} argv
 * @returns {{ apply: boolean, all: boolean, json: boolean, root: string | null } | null}
 */
export function parseCleanArgs(argv) {
  /** @type {{ apply: boolean, all: boolean, json: boolean, root: string | null }} */
  const out = { apply: false, all: false, json: false, root: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] ?? "";
    if (flag === "--apply") {
      out.apply = true;
    } else if (flag === "--all") {
      out.all = true;
    } else if (flag === "--json") {
      out.json = true;
    } else if (flag === "--root") {
      const value = argv[i + 1] ?? "";
      if (!value || value.startsWith("--")) {
        return null;
      }
      out.root = value;
      i += 1;
    } else {
      return null;
    }
  }
  return out;
}

/**
 * 跑一次清理。
 * @param {{
 *   apply?: boolean,
 *   all?: boolean,
 *   json?: boolean,
 *   root?: string | null,
 *   log?: (s: string) => void,
 *   _inspectInstances?: typeof inspectInstances,
 *   _planInstanceClean?: typeof planInstanceClean,
 *   _reapInstanceTargets?: typeof reapInstanceTargets,
 * }} [options]
 * @returns {Promise<number>}
 */
export async function devClean({
  apply = false,
  all = false,
  json = false,
  root = null,
  log = (s) => writeStdout(`${s}\n`),
  _inspectInstances = inspectInstances,
  _planInstanceClean = planInstanceClean,
  _reapInstanceTargets = reapInstanceTargets,
} = {}) {
  const selfRoot = resolveRepoRoot();
  /** @type {import("../launcher-core/dev-instances.mjs").InstancesReading} */
  let reading;
  try {
    reading = await _inspectInstances({ root: selfRoot });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(`${TAG} 探测没跑起来（${reason}）⇒ 没量到，既不判「没有孤儿」也不判「有孤儿」。`);
    return 2;
  }
  const plan = _planInstanceClean(reading.instances, { ...(root === null ? {} : { root }), all });
  if (json && !apply) {
    log(JSON.stringify({ plan, apply }, null, 2));
    return 0;
  }
  if (plan.targets.length === 0) {
    if (json) {
      log(
        JSON.stringify(
          { plan, apply, result: { reaped: 0, skippedForeign: 0, failed: 0, targets: 0 } },
          null,
          2,
        ),
      );
      return 0;
    }
    log(`${TAG} 没有可收的实例（跳过 ${plan.skipped.length} 个）。`);
    for (const item of plan.skipped) {
      log(`  跳过 ${item.root}：${item.reason}`);
    }
    return 0;
  }
  if (!json) {
    for (const target of plan.targets) {
      log(
        `  ${apply ? "将收" : "候选"} ${target.root}：${target.reason} · PID ${target.pids.join(", ")}`,
      );
    }
  }
  if (!apply) {
    log(`${TAG} 以上是计划（只读）。真收请加 --apply。`);
    return 0;
  }
  const result = await _reapInstanceTargets(plan.targets, {
    log: (/** @type {string} */ line) => {
      if (!json) {
        log(`${TAG}${line}`);
      }
    },
  });
  if (json) {
    log(JSON.stringify({ plan, apply, result }, null, 2));
    return result.failed > 0 ? 1 : 0;
  }
  log(
    `${TAG} 结果：回收 ${result.reaped} 个 PID · 跳过 ${result.skippedForeign} 个（归属不符）· ` +
      `失败/残留 ${result.failed} 个 · 涉及 ${result.targets} 个检出`,
  );
  return result.failed > 0 ? 1 : 0;
}

/** @param {string[]} argv */
export async function main(argv) {
  const parsed = parseCleanArgs(argv);
  if (parsed === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  if (parsed.json) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }
  return devClean({ ...parsed, root: parsed.root });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(scriptArgs());
}
