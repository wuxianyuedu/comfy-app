/**
 * 本地化工作流数据层（ISSUE #5512 / G-LOCAL / #5486）：语言状态机与源台词单一事实源的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { localizationAdvance, LOCALIZATION_FLOW } from "./localization-state";

describe("localizationAdvance", () => {
  it("沿合法链 source → translated → confirmed → voiced → subtitled → delivered 推进", () => {
    expect(localizationAdvance({ language: "zh", step: "source" }, "translated")).toEqual({
      language: "zh",
      next: "translated",
      valid: true,
    });
    expect(localizationAdvance({ language: "zh", step: "translated" }, "confirmed")).toEqual({
      language: "zh",
      next: "confirmed",
      valid: true,
    });
  });

  it("终态 delivered 不可再推进", () => {
    const transition = localizationAdvance({ language: "en", step: "delivered" }, "voiced");
    expect(transition.valid).toBe(false);
    expect(transition.next).toBe("delivered");
    expect(transition.reason).toBeDefined();
  });

  it("非法推进不回退状态，只给可读提示", () => {
    const transition = localizationAdvance({ language: "zh", step: "source" }, "voiced");
    expect(transition).toEqual({
      language: "zh",
      next: "source",
      valid: false,
      reason: "当前状态 source 不能推进到 voiced",
    });
  });
});

describe("LOCALIZATION_FLOW", () => {
  it("六步状态流 + delivered 终态", () => {
    expect(Object.keys(LOCALIZATION_FLOW)).toHaveLength(6);
    expect(LOCALIZATION_FLOW.delivered).toEqual([]);
  });
});
