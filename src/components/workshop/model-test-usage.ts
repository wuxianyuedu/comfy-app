// ── 测试模型：Token / 费用 / 延迟读数的纯派生（#5718）────────────────────
// 价格是用户本机配置（每 1M Token 的输入 / 输出单价），不新建计费系统：
// 没配价格就不显示金额；上游没给用量就不补零。

import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { fixed } from "~/lib/number-format";
import type { ModelTestUsage } from "./model-test-result";

export const MODEL_TEST_PRICE_STORAGE_KEY = "comfyapp:model-test:price:v1";

export type ModelTestPrice = {
  /** 每 1M 输入 Token 的价格（与收费币种一致，UI 统一按美元展示）。 */
  inputPer1M: number;
  outputPer1M: number;
};

export function readModelTestPrice(): ModelTestPrice | null {
  const raw = readStorageJson<Partial<ModelTestPrice>>(MODEL_TEST_PRICE_STORAGE_KEY, {});
  const input = raw.inputPer1M;
  const output = raw.outputPer1M;
  if (
    typeof input !== "number" ||
    !Number.isFinite(input) ||
    input < 0 ||
    typeof output !== "number" ||
    !Number.isFinite(output) ||
    output < 0
  ) {
    return null;
  }
  return input === 0 && output === 0 ? null : { inputPer1M: input, outputPer1M: output };
}

export function writeModelTestPrice(price: ModelTestPrice): void {
  writeStorageJson(MODEL_TEST_PRICE_STORAGE_KEY, price);
}

/** 估算费用（美元）；缺价格或缺对应 Token 数时返回 null，不按 0 计。 */
export function estimateModelCost(
  usage: ModelTestUsage | null | undefined,
  price: ModelTestPrice | null,
): number | null {
  if (usage === null || usage === undefined || price === null) {
    return null;
  }
  if (usage.promptTokens === undefined || usage.completionTokens === undefined) {
    return null;
  }
  return (
    (usage.promptTokens / 1_000_000) * price.inputPer1M +
    (usage.completionTokens / 1_000_000) * price.outputPer1M
  );
}

/** 列表 / 对比里的一行短读数；没有任何用量字段时返回 null。 */
export function formatUsageSummary(usage: ModelTestUsage | null | undefined): string | null {
  if (usage === null || usage === undefined) {
    return null;
  }
  const total =
    usage.totalTokens ??
    (usage.promptTokens !== undefined && usage.completionTokens !== undefined
      ? usage.promptTokens + usage.completionTokens
      : undefined);
  if (total === undefined) {
    return null;
  }
  const parts = [`${String(total)} tok`];
  if (usage.promptTokens !== undefined || usage.completionTokens !== undefined) {
    parts.push(
      `入 ${String(usage.promptTokens ?? EMPTY_PLACEHOLDER)} / 出 ${String(usage.completionTokens ?? EMPTY_PLACEHOLDER)}`,
    );
  }
  if (usage.cachedTokens !== undefined && usage.cachedTokens > 0) {
    parts.push(`缓存 ${String(usage.cachedTokens)}`);
  }
  return parts.join(" · ");
}

export function formatCost(cost: number): string {
  if (cost === 0) {
    return "$0";
  }
  if (cost < 0.000001) {
    return "<$0.000001";
  }
  return `$${fixed(cost, 6)}`;
}
