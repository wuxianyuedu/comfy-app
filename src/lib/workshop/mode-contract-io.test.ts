/**
 * 契约导入诊断与 diff 的行为判据（ISSUE #5749）：非法条目逐条报错，
 * 不再静默丢弃；diff 只比较结构，不碰写盘。
 */
import { describe, expect, it } from "vitest";

import {
  diffContracts,
  parseContractsWithDiagnostics,
  parseModeImportWithDiagnostics,
} from "./mode-contract-io";
import type { ModeContract } from "./model-mode-contract";

describe("契约导入诊断（#5749）", () => {
  it("合法 JSON 解析出契约且没有拒绝项", () => {
    const result = parseContractsWithDiagnostics([
      { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
    ]);
    expect(result.contracts.map((c) => c.mode)).toEqual(["T2I"]);
    expect(result.rejected).toEqual([]);
  });

  it("非法条目逐条报错，顶层不是数组也报错", () => {
    const result = parseContractsWithDiagnostics([
      { mode: "T2I", inputs: ["prompt"] },
      { mode: "", inputs: ["prompt"] },
      { mode: "I2I", inputs: [] },
      "not an object",
    ]);
    expect(result.rejected.map((r) => r.reason)).toEqual([
      "缺少 mode",
      "inputs 不是非空数组",
      "条目不是对象",
    ]);
    expect(parseContractsWithDiagnostics({}).rejected[0]?.reason).toBe("JSON 顶层不是数组");
  });

  it("单模式导入：接受单个对象或数组，并固定覆盖当前模式", () => {
    const single = parseModeImportWithDiagnostics({ mode: "I2V", inputs: ["first-frame"] }, "T2I");
    expect(single.contract?.mode).toBe("T2I");
    expect(single.contract?.inputs).toEqual(["first-frame"]);

    const multi = parseModeImportWithDiagnostics(
      [
        { mode: "I2V", inputs: ["first-frame"] },
        { mode: "T2I", inputs: ["prompt", "negative"] },
      ],
      "T2I",
    );
    expect(multi.contract?.mode).toBe("T2I");
    expect(multi.contract?.inputs).toEqual(["prompt", "negative"]);
    expect(parseModeImportWithDiagnostics([], "T2I").rejected[0]?.reason).toContain("没有契约");
  });

  it("diff 给出新增删除的模式与口", () => {
    const before: Array<ModeContract> = [
      { mode: "T2I", inputs: ["prompt", "negative"] },
      { mode: "I2I", inputs: ["prompt"] },
    ];
    const after: Array<ModeContract> = [{ mode: "T2I", inputs: ["prompt", "seed"] }];
    const diff = diffContracts(before, after);
    expect(diff.addedModes).toEqual([]);
    expect(diff.removedModes).toEqual(["I2I"]);
    expect(diff.addedInputs).toEqual(["seed"]);
    expect(diff.removedInputs).toEqual(["negative"]);
  });
});
