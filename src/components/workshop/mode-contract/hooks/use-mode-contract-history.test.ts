// @vitest-environment happy-dom
/**
 * 撤销 / 重做栈的行为判据（ISSUE #5750）：按模式各自持有快照，
 * 还原默认后也能靠撤销找回，历史只在内存里。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ModeContract, ModeContractInputId } from "~/lib/workshop/model-mode-contract";

import { changeSummaryFor, useModeContractHistory } from "./use-mode-contract-history";

const contract = (inputs: Array<ModeContractInputId>): ModeContract => ({
  mode: "T2I",
  inputs,
  required: inputs.includes("prompt") ? ["prompt"] : [],
});

describe("模式契约历史栈（#5750）", () => {
  it("记录→撤销→重做回到对应版本，且按模式隔离", () => {
    const { result } = renderHook(() => useModeContractHistory());
    const before = contract(["prompt"]);
    const after = contract(["prompt", "negative"]);

    act(() => {
      result.current.record(before, after);
    });
    expect(result.current.canUndo("T2I")).toBe(true);
    expect(result.current.canUndo("I2I")).toBe(false);
    expect(result.current.lastEntry?.summary.added).toEqual(["negative"]);
    /* 摘要只在「它描述的那一版」上成立（#5879）：草稿换了一版就该消失。 */
    expect(changeSummaryFor(result.current.lastEntry, after)).toEqual(
      result.current.lastEntry?.summary,
    );
    expect(changeSummaryFor(result.current.lastEntry, before)).toBeNull();

    let restored: ModeContract | null = null;
    act(() => {
      restored = result.current.undo("T2I", after);
    });
    expect(restored).toEqual(before);
    expect(result.current.canRedo("T2I")).toBe(true);

    act(() => {
      restored = result.current.redo("T2I", before);
    });
    expect(restored).toEqual(after);
  });

  it("没有快照时撤销 / 重做返回 null", () => {
    const { result } = renderHook(() => useModeContractHistory());
    let restored: ModeContract | null = contract(["prompt"]);
    act(() => {
      restored = result.current.undo("T2I", contract(["prompt"]));
    });
    expect(restored).toBeNull();
  });
});
