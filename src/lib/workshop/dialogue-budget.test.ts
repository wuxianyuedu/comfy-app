/**
 * 台词语速预算（ISSUE #5305）：中文按字、英文按词核算，超载/临界各给可读提示，
 * 形状不对的镜头跳过的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { countSpokenUnits, dialogueBudgetIssues } from "./dialogue-budget";

describe("countSpokenUnits", () => {
  it("中文按字、英文按词，中英混排各计各的", () => {
    expect(countSpokenUnits("你好世界")).toEqual({ cjk: 4, english: 0 });
    expect(countSpokenUnits("Hello world, I am here.")).toEqual({ cjk: 0, english: 5 });
    expect(countSpokenUnits("你好 Tom，走吧")).toEqual({ cjk: 4, english: 1 });
  });
});

describe("dialogueBudgetIssues", () => {
  it("形状不对（无时长/非正/非字符串台词）跳过不猜", () => {
    expect(dialogueBudgetIssues({ dialogue: "这是一句很长很长的台词", duration: 0 })).toEqual([]);
    expect(dialogueBudgetIssues({ dialogue: "你好", duration: -1 })).toEqual([]);
    expect(dialogueBudgetIssues({ dialogue: undefined, duration: 2 })).toEqual([]);
    expect(dialogueBudgetIssues({ duration: 2 })).toEqual([]);
  });

  it("中文超过 6 字/秒给可行动提示（拆分镜）", () => {
    const issues = dialogueBudgetIssues({ dialogue: "一".repeat(70), duration: 10 });
    expect(issues.join(" ")).toContain("超过 6 字/秒上限");
    expect(issues.join(" ")).toContain("拆分镜");
  });

  it("中文 5–6 字/秒给温和提示", () => {
    const issues = dialogueBudgetIssues({ dialogue: "一".repeat(55), duration: 10 });
    expect(issues.join(" ")).toContain("高于自然的 4–5 字/秒");
    expect(issues.join(" ")).not.toContain("拆分镜");
  });

  it("自然语速无声", () => {
    expect(dialogueBudgetIssues({ dialogue: "一".repeat(40), duration: 10 })).toEqual([]);
  });

  it("英文按词预算，超过 3.5 词/秒给提示", () => {
    const words = Array.from({ length: 40 }, () => "go").join(" ");
    const issues = dialogueBudgetIssues({ dialogue: words, duration: 10 });
    expect(issues.join(" ")).toContain("词/秒超过 3.5 词/秒上限");
  });
});
