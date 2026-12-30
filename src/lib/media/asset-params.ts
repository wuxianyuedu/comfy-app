/**
 * `asset-params.ts` — 资产生成参数快照的**纯派生层**（规范 17 §17.2 第①层、§18.2）。
 *
 * 详情弹窗的参数表（`deriveAssetParamRows`）与列表行的 `hasParams`（`asset-list-item.ts`）
 * 共用这一份口径：两者此前各写一套，导致「只带内部记账键 sourceKey 的手工上传资产」
 * 在详情判「无参数」、在列表却判 `hasParams: true`。内部记账键
 * （`INTERNAL_ASSET_PARAM_KEYS`）不算生成参数，既不进参数表，也不参与「参数完整」判据。
 * @module media/asset-params — 资产生成参数派生
 */
import { isRecord } from "~/lib/is-record";

/** 详情参数表的行（键已译成可读名）。 */
export type AssetParamRow = { label: string; value: string };

/**
 * 内部记账键：落库在 `asset.params` 里但**不是**生成参数，不进参数表、不算「参数完整」。
 * - `sourceKey`：远端 / 上传来源的幂等键（`asset-shared.ts` 的 `sourceKeyOf`），不可复现任何生成。
 */
export const INTERNAL_ASSET_PARAM_KEYS: ReadonlyArray<string> = ["sourceKey"];

/** 参数键 → 可读名（优先命中；其余键原样展示，不编名字）。 */
const PARAM_LABELS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:checkpoint|model)$/i, "模型"],
  [/^prompt$/i, "提示词"],
  [/^negative[_ ]?prompt$/i, "负向提示词"],
  [/^(?:sampler|sampler[_ ]?name)$/i, "采样器"],
  [/^steps$/i, "步数"],
  [/^cfg(?:_scale)?$/i, "CFG"],
  [/^seed$/i, "种子"],
  [/^(?:width|height|size|aspect[_ ]?ratio|megapixels)$/i, "尺寸"],
];

function paramLabelOf(key: string): string {
  for (const [pattern, label] of PARAM_LABELS) {
    if (pattern.test(key)) {
      return label;
    }
  }
  return key;
}

function paramValueText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/** 该键是否属于内部记账键（不计入生成参数）。 */
export function isInternalAssetParamKey(key: string): boolean {
  return INTERNAL_ASSET_PARAM_KEYS.includes(key);
}

/**
 * 把参数快照折成详情弹窗的行：已知键按可读名排前，其余键保持原键名跟在后面；
 * 值一律转字符串（对象 / 数组 JSON 化，不截断——弹窗内自行滚动）。
 * `workflowName` 单独给（它不在 params 里）。内部记账键跳过。
 */
export function deriveAssetParamRows(
  params: unknown,
  extra?: { workflowName?: string | null },
): Array<AssetParamRow> {
  const rows: Array<AssetParamRow> = [];
  const seen = new Set<string>();
  const push = (label: string, value: unknown) => {
    const text = paramValueText(value);
    if (text === "") {
      return;
    }
    rows.push({ label, value: text });
    seen.add(label);
  };
  if (extra?.workflowName) {
    push("工作流", extra.workflowName);
  }
  if (isRecord(params)) {
    const keys = Object.keys(params).filter((key) => !isInternalAssetParamKey(key));
    for (const [pattern, label] of PARAM_LABELS) {
      for (const key of keys) {
        if (pattern.test(key) && !seen.has(label)) {
          push(label, params[key]);
        }
      }
    }
    for (const key of keys) {
      const label = paramLabelOf(key);
      if (!seen.has(label)) {
        push(label, params[key]);
      }
    }
  }
  return rows;
}

/**
 * 参数快照里是否有真正可复现的生成参数（列表 `hasParams` 与详情徽标共用这一个口径）。
 * 只含内部记账键 / 空串值的快照判 `false` —— 「参数完整」「可 1:1 重新生成」才不是空话。
 */
export function hasGenerationParams(params: unknown): boolean {
  return deriveAssetParamRows(params).length > 0;
}
