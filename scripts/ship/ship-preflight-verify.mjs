#!/usr/bin/env node
/**
 * ship-preflight-verify.mjs —— 阶段 0 的 **verify:changed 可选接入**（本地可信增量校验）。
 *
 * 默认不强制跑：本地默认档已经串跑 D0 预跑，再叠一条分钟级的 verify:changed 会把
 * 每次提交拖慢，也会让「双付」变成常态。所以这里只做两件事：
 *
 *   · 默认念一行读数，把入口摆在流程默认路径上（开发者能看见「提交前该跑什么」）；
 *   · 显式给 `--verify` 时真的跑 `scripts/devtools/verify-changed.mjs`，红 / 没跑起来
 *     按阶段 0 既有口径落码停手，与 D0 预跑同权。
 *
 * 它不另立判定：结论只读 verify-changed.mjs 自己的退出码（0 全绿 / 1 有档红 /
 * 2 没跑起来或改动面为空）；也不替它传旗标，调的就是既有入口原样命令。
 *
 * @module scripts/ship/ship-preflight-verify.mjs — 阶段 0 的 verify:changed 接线（无退出码）
 */
import { CODE } from "./ship-core.mjs";

/** verify:changed 的墙钟预算：它内部最多 6 档、每档 180s，再留 60s 收口余量。 */
const VERIFY_CHANGED_BUDGET_MS = 6 * 180_000 + 60_000;

/** 默认不跑时的读数：入口在该被看见的地方，但不替人决定跑不跑。 */
const DEFAULT_SKIP_WHY =
  "默认不强制，避免与 D0 预跑叠加；建议提交前手动跑 `pnpm verify:changed`" +
  "（本地可信增量校验，不能替代平台全套），或加 `--verify` 接在阶段 0";

/**
 * 这一格该不该跑、为什么没跑（纯函数，用例直接钉）。
 *
 * @param {{
 *   enabled: boolean,
 *   dryRun: boolean,
 *   depsState: string,
 * }} input 判定输入（`enabled` 取 `--verify`，`depsState` 取 `readFreshnessState` 的原值）
 * @returns {{run: boolean, why: string | null}} `why` 只在「该跳过且值得念」时给
 */
export function decideVerifyChanged({ enabled, dryRun, depsState }) {
  if (!enabled) {
    return { run: false, why: DEFAULT_SKIP_WHY };
  }
  if (dryRun) {
    return { run: false, why: "--dry-run 只念计划（要接在提交前就给 --verify 真跑）" };
  }
  if (depsState !== "clean") {
    return {
      run: false,
      why: `依赖没就绪（判据原值 ${depsState}）⇒ verify:changed 起不来，跳过`,
    };
  }
  return { run: true, why: null };
}

/**
 * 跑一次 `scripts/devtools/verify-changed.mjs`（原样命令，不换旗标）。
 *
 * @param {{
 *   run: (cmd: string, args: string[], opts?: {timeoutMs?: number}) => import("./ship-exec.mjs").ExecResult,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 *   now?: () => number,
 * }} ctx 与装配层同一把 `run`
 * @returns {{status: number, ms: number}} 判据自己的退出码 + 墙钟
 */
export function runVerifyChanged({ run, relay, now = Date.now }) {
  const started = now();
  const r = run("node", ["scripts/devtools/verify-changed.mjs"], {
    timeoutMs: VERIFY_CHANGED_BUDGET_MS,
  });
  if (r.status !== 0) {
    relay(r);
  }
  return { status: r.status, ms: Math.max(0, now() - started) };
}

/**
 * 阶段 0 的实际接线：按旗标决定跑不跑、跑完落读数、返回要并入 `codes` 的码。
 *
 * 返回 `null` 表示这一格按设计没跑（默认提示 / dry-run / 依赖没就绪）：不压码，
 * 只念一行读数；返回 `CODE.GREEN` 继续后续段；红 / 没跑起来返回非绿码，由调用方
 * 停手（与 D0 预跑同权）。
 *
 * @param {{
 *   opt: {verify?: boolean, dryRun?: boolean},
 *   depsState: string,
 *   run: (cmd: string, args: string[], opts?: {timeoutMs?: number}) => import("./ship-exec.mjs").ExecResult,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 *   log: (s: string) => void,
 *   now?: () => number,
 * }} ctx
 * @returns {number | null}
 */
export function runVerifyChangedStage({ opt, depsState, run, relay, log, now = Date.now }) {
  const decision = decideVerifyChanged({
    enabled: opt.verify === true,
    dryRun: opt.dryRun === true,
    depsState,
  });
  if (!decision.run) {
    if (decision.why !== null) {
      log(formatVerifyChangedLine({ skippedLine: decision.why }));
    }
    return null;
  }
  const verified = runVerifyChanged({ run, relay, now });
  log(formatVerifyChangedLine({ status: verified.status, ms: verified.ms, skippedLine: null }));
  if (verified.status === 0) {
    return CODE.GREEN;
  }
  return verified.status === 1 ? CODE.RED : CODE.NOT_RUN;
}

/**
 * 汇总那一行（读数形状只有这一处）。
 *
 * @param {{status?: number | null, ms?: number, skippedLine: string | null}} readout
 * @returns {string} 给 `log` 的单行读数
 */
export function formatVerifyChangedLine({ status = null, ms = 0, skippedLine }) {
  if (skippedLine !== null) {
    return `[ship] verify:changed：没跑（${skippedLine}）。`;
  }
  const sec = (ms / 1000).toFixed(1);
  if (status === 0) {
    return `[ship] verify:changed：全绿（${sec}s）。本地可信增量，不能替代平台全套。`;
  }
  if (status === 1) {
    return `[ship] verify:changed：有档红（${sec}s）⇒ 上面是 verify-changed.mjs 的原话，修完再 ship。`;
  }
  return `[ship] verify:changed：没跑起来（exit ${status}，${sec}s）⇒ 不是绿，不冒充通过。`;
}
