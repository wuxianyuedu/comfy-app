import { describe, expect, it } from "vitest";

import { applySeedModeOverride } from "./workflow-model-test";

// #6458：把用户选的 seed 四态覆盖到封装已落好的 control_after_generate 落点上。
describe("applySeedModeOverride", () => {
  it("覆盖已有的 control_after_generate 值（random → randomize）", () => {
    const out = applySeedModeOverride(
      [
        { name: "seed", nodeId: "3", value: 42 },
        { name: "control_after_generate", nodeId: "3", value: "fixed" },
      ],
      "random",
    );
    const cag = (out ?? []).filter((i) => i.name === "control_after_generate");
    expect(cag).toEqual([{ name: "control_after_generate", nodeId: "3", value: "randomize" }]);
  });

  it("没有 cag 项但有 seed 值项时，按 seed 节点补一条", () => {
    const out = applySeedModeOverride([{ name: "seed", nodeId: "7", value: 1 }], "fixed");
    expect(out).toEqual([
      { name: "seed", nodeId: "7", value: 1 },
      { name: "control_after_generate", nodeId: "7", value: "fixed" },
    ]);
  });

  it("没有 seed 落点（工作流没连 seed 口）时原样返回", () => {
    const inputs = [{ name: "text", nodeId: "1", value: "hi" }];
    expect(applySeedModeOverride(inputs, "random")).toBe(inputs);
  });

  it("未选 / 非法四态时原样返回", () => {
    const inputs = [{ name: "seed", nodeId: "3", value: 42 }];
    expect(applySeedModeOverride(inputs, undefined)).toBe(inputs);
    expect(applySeedModeOverride(inputs, "bogus")).toBe(inputs);
  });

  it("noise_seed 也算 seed 落点", () => {
    const out = applySeedModeOverride([{ name: "noise_seed", nodeId: "9", value: 5 }], "increment");
    expect(out).toContainEqual({
      name: "control_after_generate",
      nodeId: "9",
      value: "increment",
    });
  });
});
