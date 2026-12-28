// ── 开发检出的「交回代码库」出口 ──────────────────────────────────────
// 入库的 `mode-contract-defaults.json` 只在开发检出里经显式「保存到代码库」
// 动作写回（`mode-contract.server.ts` 的 `saveModeContractDefaults`），提交仍走人。
// 这里给的是纯函数那一半：把当前生效注册表压成入库文件该有的全文，并算出与
// 基线之间的差异（含新增、改名、删除），供界面复制 / 下载 / 写回共用。

import { configuredModeContracts, modeContractSignature } from "./model-mode-contract";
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
 *  直接由**当前生效注册表**生成：新增模式、改名、删除模式都按界面所见落进基线，
 *  不再按静态工作流类型表补齐或复活已删模式。 */
export function projectDefaultsJsonFile(effective: ReadonlyArray<ModeContract>): string {
  return `${JSON.stringify(toEntryShape(effective), null, 2)}\n`;
}

/** 生效注册表与基线的差异（含改名、改口、新增与删除），界面据此说「几条待写回」。 */
export function defaultsDiffAgainst(
  effective: ReadonlyArray<ModeContract>,
  baseline: ReadonlyArray<ModeContract> = configuredModeContracts(),
): { changed: Array<ModeContract>; deleted: Array<string> } {
  const byMode = new Map(baseline.map((c) => [c.mode, c]));
  const live = new Set(effective.map((c) => c.mode));
  return {
    changed: effective.filter((contract) => {
      const base = byMode.get(contract.mode);
      return !base || modeContractSignature(base) !== modeContractSignature(contract);
    }),
    deleted: baseline.flatMap((c) => (live.has(c.mode) ? [] : [c.mode])),
  };
}

/** 生效注册表里与入库基线**不同**的模式（界面据此说「这次要带几条回去」）。 */
export function changedAgainstDefaults(
  effective: ReadonlyArray<ModeContract>,
  baseline: ReadonlyArray<ModeContract> = configuredModeContracts(),
): Array<ModeContract> {
  return defaultsDiffAgainst(effective, baseline).changed;
}
