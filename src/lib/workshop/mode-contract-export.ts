// ── 开发检出的「交回代码库」出口（ISSUE #5879）──────────────────────────
// 入库的 `mode-contract-defaults.json` 运行期只读（ISSUE #5001）—— 那条纪律本身
// 不改：进程不去写 `src/**`。但开发检出里改完契约之后，「把这份基线交回代码库」
// 这件事仍然要做，而此前它唯一的走法是手改 JSON 再提 PR，凭记忆抄一遍完整基线。
// 这里给的是那一半：把当前生效注册表压成入库文件该有的全文，由人复制 / 下载后
// 随一次提交回库。纯函数、零 IO —— 落盘与提交都留在人手里。

import {
  ALL_CONTRACT_MODES,
  configuredModeContracts,
  modeContractSignature,
} from "./model-mode-contract";
import type { ModeContract } from "./model-mode-contract";

/** 有效契约里 `undefined` 的 `required` 是「没配过、走内置默认」—— 入库文件不写
 *  这一格。整格剥掉，让写出来的全文与手写的那份同形；配过的照原样带上，不在这里
 *  做归一化（归一化只有 `parseModeContracts` 一处，见规范 §12.18）。 */
function toEntryShape(contracts: ReadonlyArray<ModeContract>): Array<ModeContract> {
  return contracts.map((contract) => {
    if (contract.required !== undefined) {
      return contract;
    }
    const rest: ModeContract = { ...contract };
    delete rest.required;
    return rest;
  });
}

/** 入库基线文件的全文（形如 `mode-contract-defaults.json` 的 2 空格缩进 + 末尾换行）。
 *
 *  基准是**已编译进包的那份**（`configuredModeContracts()` 的缺省入参）——
 *  与 `MODE_CONTRACT_DEFAULTS_REL_PATH` 指向同一个文件，所以这份全文覆盖过去
 *  就是在改基线，不会把别的模式漏掉：全部生成类模式都在，缺项由推导兜底补齐。 */
export function projectDefaultsJsonFile(effective: ReadonlyArray<ModeContract>): string {
  return `${JSON.stringify(configuredModeContracts(ALL_CONTRACT_MODES, toEntryShape(effective)), null, 2)}\n`;
}

/** 生效注册表里与入库基线**不同**的模式（界面据此说「这次要带几条回去」）。 */
export function changedAgainstDefaults(
  effective: ReadonlyArray<ModeContract>,
): Array<ModeContract> {
  const baseline = new Map(configuredModeContracts().map((c) => [c.mode, c]));
  return effective.filter((contract) => {
    const base = baseline.get(contract.mode);
    return !base || modeContractSignature(base) !== modeContractSignature(contract);
  });
}
