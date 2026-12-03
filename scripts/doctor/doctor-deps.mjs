/**
 * doctor-deps.mjs —— `pnpm doctor:env` 与 `check-deps-freshness` 之间的薄桥（ISSUE #5448）。
 *
 * 为什么单独一份而不是在 `doctor-checks.mjs` 里直接 import 那个判据：那份判据的文件
 * 太大（`check-deps-freshness.mjs` 七百多行）。这一层只做两件事：把它取过来、
 * 再翻译成 doctor 的读数形状 —— **一个判定都不加**（判据只有一份出处）。
 *
 * 单独成文件的第二个理由在测试面：这样 `doctor-checks.mjs` 不为「读一遍 git」
 * 付一份静态依赖，用例换掉这一项时也不必把整份判据模块拖进来。
 *
 * 用法：`pnpm doctor:env`（经由 `doctor-checks.mjs` 的 `checkFreshness`）。
 *
 * 边界：它**不** `git fetch`、不写文件 —— 远端那一层新不新由判据自己打 `[未校验]`。
 * `pnpm check:deps-freshness` 是它的完整档（人读版输出、`--json`、`--offline`）。 */
import { runFreshnessCheck } from "../gates/check-deps-freshness.mjs";

export { describeDepsFreshness } from "./doctor-core.mjs";

/**
 * 跑一次既有的新鲜度判据，只取 doctor 需要的三格。
 *
 * @param {string} root
 * @returns {{ code: number, installState: string | null, remoteDrifts: number }}
 */
export function checkDepsFreshness(root) {
  const result = runFreshnessCheck(root);
  return {
    code: result.code,
    installState: result.installDrift?.state ?? null,
    remoteDrifts: result.remoteDrifts.length,
  };
}
