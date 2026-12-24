import { describe, expect, it } from "vitest";

import { shotLabel, shotNumber } from "./shot-label";

describe("shotLabel", () => {
  it("1 起存储原样展示；历史 0 号兜底为第 1 镜，绝不输出 0", () => {
    expect(shotLabel(1)).toBe("1");
    expect(shotLabel(12)).toBe("12");
    expect(shotLabel(0)).toBe("1");
    expect(shotLabel("0")).toBe("1");
    expect(shotLabel(-3)).toBe("1");
    expect(shotNumber("2")).toBe(2);
  });

  it("非数字脏值不丢原文", () => {
    expect(shotLabel("demo")).toBe("demo");
  });
});
