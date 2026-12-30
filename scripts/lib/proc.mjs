/**
 * scripts/lib/proc.mjs — 子进程执行的公共出口（＃7918）。
 *
 * 唯一实现仍是 `scripts/launcher-core/shell.mjs`（超时、三态、整树回收的既有口径）；
 * 本模块只做**脚本侧统一入口**：新脚本从 `scripts/lib/proc.mjs` 取，不再各自拼
 * `spawnSync` 或直接 import 内部编排文件。
 */
import {
  GATE_STEP_DEFAULT_BUDGET_MS,
  abortedAdvice,
  classifyOutcome,
  runGateStep,
  runPnpmSync,
  runSync,
} from "../launcher-core/shell.mjs";

export {
  GATE_STEP_DEFAULT_BUDGET_MS,
  abortedAdvice,
  classifyOutcome,
  runGateStep,
  runPnpmSync,
  runSync,
};

/**
 * 同步跑一条命令并返回三态结果（`runGateStep` 的别名，语义完全一致）。
 *
 * @param {string} command
 * @param {string[]} [args]
 * @param {Record<string, unknown>} [options]
 * @returns {ReturnType<typeof runGateStep>}
 */
export function runCommand(command, args = [], options = {}) {
  return runGateStep(command, args, options);
}
