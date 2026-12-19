// @vitest-environment happy-dom
// Token / 费用读数的纯派生（#5718）：价格未配置不显示金额、上游缺字段不补零。
import { beforeEach, describe, expect, it } from "vitest";

import {
  estimateModelCost,
  formatCost,
  formatUsageSummary,
  MODEL_TEST_PRICE_STORAGE_KEY,
  readModelTestPrice,
  writeModelTestPrice,
} from "./model-test-usage";

beforeEach(() => {
  window.localStorage.clear();
});

describe("model-test-usage", () => {
  it("价格未配置 → null；配置后按每 1M 输入/输出估算", () => {
    expect(readModelTestPrice()).toBeNull();
    writeModelTestPrice({ inputPer1M: 2, outputPer1M: 8 });
    expect(window.localStorage.getItem(MODEL_TEST_PRICE_STORAGE_KEY)).not.toBeNull();
    expect(readModelTestPrice()).toEqual({ inputPer1M: 2, outputPer1M: 8 });

    const usage = { completionTokens: 500_000, promptTokens: 250_000, totalTokens: 750_000 };
    expect(estimateModelCost(usage, readModelTestPrice())).toBeCloseTo(4.5, 6);
  });

  it("缺某一侧 Token 或价格时不按 0 计", () => {
    expect(estimateModelCost({ totalTokens: 10 }, { inputPer1M: 1, outputPer1M: 1 })).toBeNull();
    expect(estimateModelCost({ completionTokens: 1, promptTokens: 1 }, null)).toBeNull();
  });

  it("短读数与金额格式：总 Token、入/出、缓存命中；0 显示 $0", () => {
    expect(formatUsageSummary(null)).toBeNull();
    expect(formatUsageSummary({ completionTokens: 2, promptTokens: 3 })).toBe(
      "5 tok · 入 3 / 出 2",
    );
    expect(formatUsageSummary({ cachedTokens: 4, totalTokens: 9 })).toBe("9 tok · 缓存 4");
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(0.123456)).toBe("$0.123456");
  });
});
