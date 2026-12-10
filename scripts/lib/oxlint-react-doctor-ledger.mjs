/**
 * react-doctor 那 56 条**有存量**规则的逐文件挂账（ISSUE #6444 第三批，2026-12-10）。
 *
 * 口径与 T1 语义规则批（`oxlint.parity.config.mjs` 的 `no-unsafe-type-assertion` 块）、
 * B5 清账批同一条：**规则开给新代码，存量按逐字文件路径豁免**。名单里全是路径字面量、
 * 不用 glob —— 新增文件**不自动继承**豁免，这是刻意的。清一份就从对应那行删掉。
 *
 * 路径里带 glob 元字符的 11 份（src/app/(main)/…）用**字符类**写成 [(] 与 [)]：
 * 反斜杠转义会撞已清零的 unicorn/prefer-string-raw（check-oxlint-zero-rules 当场红），
 * 而字符类实测能命中（不转义则整块 override 对这 11 份**静默无效**）。
 *
 * 逐条处数 / 份数、为什么这批不开（阈值档要先拍阈值）见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` 的 §4.3。
 *
 * 纯数据、零 import；由 `scripts/lib/oxlint-full-ruleset-batch.mjs` 的
 * `fullRulesetOverrides` 拼进判决面。
 *
 */
import { reactDoctorLedgerOverridesPart as part1 } from "./oxlint-react-doctor-ledger-p1.mjs";
import { reactDoctorLedgerOverridesPart as part2 } from "./oxlint-react-doctor-ledger-p2.mjs";

/**
 * 合并后的挂账块（口径与拆份理由见文件头；每份文件只装数据）。
 *
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap}>}
 */
export const reactDoctorLedgerOverrides = [...part1, ...part2];
