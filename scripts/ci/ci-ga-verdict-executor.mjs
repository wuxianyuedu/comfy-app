#!/usr/bin/env node
/**
 * `ci-ga-verdict-executor.mjs` —— GA 回读族「这一跳的执行者到底在不在场」的那一枚读数。
 *
 * ## 它解决的是哪一种误读（ISSUE #6461）
 *
 * 本族（开跑前取证 `ci-ga-verdict-evidence.mjs`、归属链 `ci-ga-verdict-status.mjs`、
 * 回读格 `ci-ga-verdict-readout.mjs`）读平台数据**只有一条路**：经 `makeRunner()`
 * 起 `cnb` 子进程。而当 `cnb` 不在这台机器的 PATH 上时，spawn 层回的是
 * `{ error: "ENOENT", status: -1 }`，`cnbJson()` 对 `ENOENT` 直接回 `null` ——
 * 于是「这台机器上没有 `cnb`」与「平台答了个空 / 没答」在读数上**长得一模一样**。
 *
 * 现场（PR #6460 · `cnb-qi7-1k9fhn8aj` · `stage-0`）：那一格跑在平台池 Linux 容器里，
 * 容器里没有 `cnb`，于是日志恒为
 *
 *   L2  [ga-readout] 取证：构建列表取不到（`cnb` 不可用 / 平台没答）…
 *   L8  [ga-readout] 归属：回调构建列表取不到 ⇒ 归户证据缺席…
 *
 * 同一份代码在**本机**（`cnb` 在 PATH 上）读同一笔回调 build 是正常的
 * （`pr=6460 / sha=02cf5da8`）—— 所以缺的不是读权、不是端点、也不是代码，
 * 是**执行者本身**。两种缺席的下一动作完全不同：前者「把 `cnb` 装上」，后者才是
 * 「查令牌 / 查端点 / 查读权」。
 *
 * ## 判据只有一条
 *
 * 只认 spawn 层的那两个形状（`error === "ENOENT"` / `status === -1`），与
 * `cnbJson()` 里「`ENOENT` ⇒ 没跑起来」同一口径。平台答了（哪怕答的是 403）
 * 说明命令起起来了，**不算**缺席。
 *
 * ⚠️ 本模块**不改任何判决**：执行者缺席在三个调用点上都是「证据缺席」，退码仍是
 * `2`（fail-closed 拦合）。它只让日志说得清是哪一种缺席。
 *
 * @module scripts/ci/ci-ga-verdict-executor — 「执行者不在场」的判据（一份实现、三处出口）
 */

/**
 * 这一跳的读数**是不是「执行者不在场」**。
 *
 * @param {unknown} result 执行者回执（`ExecResult`）；字符串 / null 一律不算缺席
 * @returns {boolean} true ⇒ 这一跳的命令根本没被起起来
 */
export function executorAbsent(result) {
  if (result === null || typeof result !== "object") {
    return false;
  }
  const { error, status } = /** @type {{error?: unknown, status?: unknown}} */ (result);
  return String(error ?? "") === "ENOENT" || status === -1;
}

/**
 * 探一次「这台机器上起不起得来 `cnb`」。
 *
 * 只在**已经确认读不到数据**之后调用（那时多跑一次 `cnb --version` 的代价可以忽略，
 * 而它换来的是「该装工具」与「该查令牌」这两条完全不同的下一动作）。
 *
 * @param {(cmd: string, args: string[]) => unknown} exec 执行者（`makeRunner()` 的产物）
 * @returns {boolean} true ⇒ 执行者不在场
 */
export function probeExecutorAbsent(exec) {
  if (typeof exec !== "function") {
    return false;
  }
  try {
    return executorAbsent(exec("cnb", ["--version"]));
  } catch {
    /* 探测自己坏掉不构成结论：证据不全不作恶（与另几处同一条安全边际）。 */
    return false;
  }
}
