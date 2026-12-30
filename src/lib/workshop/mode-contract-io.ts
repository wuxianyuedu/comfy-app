// ── 模式契约的导入/导出辅助（ISSUE #5749）──────────────────────────────
// 导入侧把「哪一条被拒绝、为什么」显式返回，而不是靠 `parseModeContracts` 静默
// 丢弃；diff 只比较结构（新增/删除的模式与口），不碰写盘，导出沿用
// `~/lib/browser-io` 的唯一出口。

import { isRecord } from "~/lib/is-record";

import { parseModeContracts, type ModeContract } from "./model-mode-contract";

export type ContractRejection = {
  /** 原数组里的下标（-1 = 顶层不是数组）。 */
  index: number;
  reason: string;
};

export type ContractParseResult = {
  contracts: Array<ModeContract>;
  rejected: Array<ContractRejection>;
};

/** 解析一份导入的 JSON，逐条报告被拒绝的条目。 */
export function parseContractsWithDiagnostics(raw: unknown): ContractParseResult {
  if (!Array.isArray(raw)) {
    return { contracts: [], rejected: [{ index: -1, reason: "JSON 顶层不是数组" }] };
  }
  const rejected: Array<ContractRejection> = [];
  raw.forEach((item, index) => {
    if (!isRecord(item)) {
      rejected.push({ index, reason: "条目不是对象" });
      return;
    }
    if (typeof item["mode"] !== "string" || item["mode"].trim() === "") {
      rejected.push({ index, reason: "缺少 mode" });
      return;
    }
    if (!Array.isArray(item["inputs"]) || item["inputs"].length === 0) {
      rejected.push({ index, reason: "inputs 不是非空数组" });
      return;
    }
  });
  return { contracts: parseModeContracts(raw), rejected };
}

/** 单模式导入：接受单个契约对象或契约数组，只取当前模式要覆盖的那一份
 *  （数组里优先取同模式码的条目），并把模式码固定为当前模式。 */
export function parseModeImportWithDiagnostics(
  raw: unknown,
  mode: string,
): { contract: ModeContract | null; rejected: Array<ContractRejection> } {
  if (Array.isArray(raw) && raw.length === 0) {
    return { contract: null, rejected: [{ index: -1, reason: "JSON 里没有契约条目" }] };
  }
  const parsed = parseContractsWithDiagnostics(Array.isArray(raw) ? raw : [raw]);
  if (parsed.contracts.length === 0) {
    return { contract: null, rejected: parsed.rejected };
  }
  const upper = mode.toUpperCase();
  const picked =
    parsed.contracts.find((contract) => contract.mode.toUpperCase() === upper) ??
    parsed.contracts[0];
  return {
    contract: picked ? { ...picked, mode: upper } : null,
    rejected: parsed.rejected,
  };
}

export type ContractDiff = {
  addedInputs: Array<string>;
  addedModes: Array<string>;
  removedInputs: Array<string>;
  removedModes: Array<string>;
};

/** 两份注册表之间的结构 diff（按模式码与口 id，顺序无关）。 */
export function diffContracts(
  from: ReadonlyArray<ModeContract>,
  to: ReadonlyArray<ModeContract>,
): ContractDiff {
  const fromModes = new Set(from.map((c) => c.mode));
  const toModes = new Set(to.map((c) => c.mode));
  const fromInputs = new Set(from.flatMap((c) => c.inputs));
  const toInputs = new Set(to.flatMap((c) => c.inputs));
  return {
    addedModes: [...toModes].filter((m) => !fromModes.has(m)),
    removedModes: [...fromModes].filter((m) => !toModes.has(m)),
    addedInputs: [...toInputs].filter((i) => !fromInputs.has(i)),
    removedInputs: [...fromInputs].filter((i) => !toInputs.has(i)),
  };
}
