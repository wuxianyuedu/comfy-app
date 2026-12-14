#!/usr/bin/env node
/**
 * `ci-ga-verdict-hop-runner.mjs` —— 归属链每一跳的「谁去执行、准它挂多久」（ISSUE #6685）。
 *
 * ## 为什么需要这一层
 *
 * 归属链（认「这条 commit-status 绑的是哪个 sha」）每次读平台都经 `makeRunner()` →
 * `spawnSync`，单次超时 180s。**同步阻塞一次就把整个事件循环堵住**：回读格轮询循环里
 * 那句「到 deadline 就收工」根本轮不到执行，真正决定收工的是子进程的超时。现场
 * （ISSUE #6647 评论 1，本机 win32、只 mock HTTP）：PATH 上有真 `cnb` 的那一跑
 * **40s 被外层强杀、stdout 一行都没有**，而同一份判据把 PATH 收窄后 1s 正常收工。
 *
 * ## 判据
 *
 * 每一跳的超时 = `max(1, min(单跳上限, 剩余预算))`：
 *
 *   · 压到剩余预算以内 ⇒ 最坏情况变成「这一跳超时返回（`ETIMEDOUT`）⇒ 下一眼判
 *     deadline ⇒ 正常收工并把结论行 flush 出去」，而不是「整体挂死到外层来杀」。
 *     这就是 ISSUE #6685 两条实施路线里的第二条（保留同步执行者）。
 *   · **下限是 1 而不是 0**：`spawnSync` 的 `timeout: 0` 是「不限时」，正好是反向的
 *     语义 —— 预算用尽时给 0 等于把 180s 的挂死请回来。所以预算没了也照旧起这一跳，
 *     只是最多给它 1ms。
 *   · 超时那一族的形状与 `runGateStep()` 一致（`error: "ETIMEDOUT"` / `status: -1` /
 *     `timedOut: true`），下游 `executorAbsent()` 据此把「起起来了但没答上」与
 *     「这台机器上根本没有 `cnb`」分开 —— 两档的下一动作正相反（等预算 vs 装工具）。
 *
 * @module scripts/ci/ci-ga-verdict-hop-runner — 「这一跳还准不准起、准起多久」
 */
import path from "node:path";

import { makeRunner } from "../ship/ship-exec.mjs";

/** 单跳上限：与 `makeRunner()` 的缺省同值，只在「剩余预算比它更宽」时生效。 */
const HOP_TIMEOUT_MS = 180_000;

/** 执行者缺席时的那一份回执（`io.run === null` ⇒ 整条链不取，归属表为空 ⇒ 照旧入账）。 */
const ABSENT_RESULT = { error: "ENOENT", status: -1, stdout: "", stderr: "" };

/**
 * 一次执行的选项。`timeoutMs` 是本模块**唯一**会改写的键（压成剩余预算）；
 * 其余键（`env` / `encoding` 等 `makeRunner()` 认的那些）原样带下去 ——
 * 「只想多带一个旗标」的调用不许因为过了这一层就变成另一件事。
 *
 * @typedef {object} HopOpts
 * @property {number} [timeoutMs] 这一跳最多能挂多久（本模块会压小，不会放大）
 * @property {Record<string, string>} [env] 叠加到子进程环境上的额外变量
 */

/**
 * 一位（同步）执行者的形状：`makeRunner()` 的产物，也是用例注入的那一格。
 *
 * @typedef {(cmd: string, args: Array<string>, opts?: HopOpts) => any} HopExec
 */

/**
 * 把一位同步执行者包成「每一跳都受剩余预算约束」的形态。判据就是上面头注那一行。
 *
 * @param {object} io 注入面
 * @param {() => number} io.remaining 剩余预算（毫秒；可以为负 —— 这里自己夹到 0）
 * @param {HopExec | null | undefined} io.run 原始执行者；`null` / 缺席 ⇒ 回「执行者缺席」那一份
 * @param {number} [io.cap] 单跳上限（用例可压小；默认 180s）
 * @returns {HopExec} 受预算约束的执行者
 */
export function makeBudgetedRunner({ cap = HOP_TIMEOUT_MS, remaining, run }) {
  const exec = typeof run === "function" ? run : () => ABSENT_RESULT;
  return (cmd, args, opts = {}) => {
    const left = Math.max(0, Math.floor(remaining()));
    return exec(cmd, args, {
      ...opts,
      /* 1 是下限（不是 0）：`timeout: 0` 在 `spawnSync` 里等于「不限时」。 */
      timeoutMs: Math.max(1, Math.min(opts.timeoutMs ?? cap, left)),
    });
  };
}

/**
 * 回读格要的那一位「归属链执行者」：`io.run` 注入优先（用例给假执行者就不碰平台，
 * 显式给 `null` 就整条链不取），否则按检出根起真的 `cnb`；随即压上剩余预算。
 *
 * 这两件事放在一起是**一处判据**：谁是执行者与准它挂多久都由 `--budget-ms` 说了算，
 * 拆到两处就会出现「换执行者顺手把预算约束丢了」。回读格那边只剩一行装配。
 *
 * @param {object} io 注入面
 * @param {number} io.deadline 收工时刻（毫秒，与 `now()` 同一坐标系）
 * @param {{run?: HopExec | null}} io.injection `main()` 收到的注入面
 * @param {() => number} io.now 时钟（用例注入假时钟）
 * @returns {HopExec} 受预算约束的执行者
 */
export function makeBudgetedExecutor({ deadline, injection, now }) {
  const run =
    "run" in injection && injection.run !== undefined
      ? injection.run
      : makeRunner(path.resolve(import.meta.dirname, "../.."));
  return makeBudgetedRunner({ remaining: () => Math.max(0, deadline - now()), run });
}
