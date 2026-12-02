import { describe, expect, it } from "vitest";

import { hasExecutableWorkflow } from "./execution-shape";

const raw = { nodes: [{ id: "1", type: "KSampler" }] };

describe("hasExecutableWorkflow —— 可执行形态的唯一判据", () => {
  it("启用且有 RAW 原件才可跑", () => {
    expect(hasExecutableWorkflow({ enabled: true, rawJson: raw })).toBe(true);
  });

  it("停用是硬闸：即便有 RAW 原件也拒绝（#5676）", () => {
    expect(hasExecutableWorkflow({ enabled: false, rawJson: raw })).toBe(false);
  });

  it("没 RAW 原件不可跑；enabled 缺省按启用处理（兼容旧调用方）", () => {
    expect(hasExecutableWorkflow({ enabled: true, rawJson: null })).toBe(false);
    expect(hasExecutableWorkflow({ rawJson: raw })).toBe(true);
  });
});
