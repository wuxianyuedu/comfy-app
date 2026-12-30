// @vitest-environment happy-dom
/**
 * 保存队列的行为判据（ISSUE #5746）：复现「切模式丢草稿」与「连续切模式
 * 整表互相覆盖」两个缺陷。只判队列自己的状态机，视图交互由
 * `ModeContractEditorView.test.tsx` 的「重试保存」用例守住。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import { useModeContractSaveQueue } from "./use-mode-contract-save-queue";

const contract = (mode: string): ModeContract => ({
  mode,
  inputs: ["prompt"],
  required: ["prompt"],
});

describe("模式契约保存队列（#5746）", () => {
  it("保存失败按模式留住草稿，重新选中可据此重试", async () => {
    const save = vi
      .fn<(contracts: Array<ModeContract>) => Promise<void>>()
      .mockRejectedValueOnce(new Error("写入失败"))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractSaveQueue(save, [contract("I2I")], vi.fn()));

    await act(async () => {
      await result.current.enqueue(contract("T2I"));
    });

    const failed = result.current.failedDrafts.get("T2I");
    expect(failed?.contract.mode).toBe("T2I");
    expect(failed?.error).toContain("写入失败");
    expect(result.current.lastError).toContain("写入失败");

    /* 重试成功后该模式的失败草稿被清掉。 */
    await act(async () => {
      await result.current.enqueue(contract("T2I"));
    });
    expect(result.current.failedDrafts.has("T2I")).toBe(false);
  });

  it("连续两份草稿串行提交，后一份以前一份落盘结果为基线", async () => {
    const seen: Array<Array<string>> = [];
    const save = vi.fn(async (all: Array<ModeContract>) => {
      seen.push(all.map((c) => c.mode));
      await Promise.resolve();
    });
    const { result } = renderHook(() => useModeContractSaveQueue(save, [contract("I2I")], vi.fn()));

    let first!: Promise<Array<ModeContract> | null>;
    let second!: Promise<Array<ModeContract> | null>;
    act(() => {
      first = result.current.enqueue(contract("A"));
      second = result.current.enqueue(contract("B"));
    });
    await act(async () => {
      await Promise.all([first, second]);
    });

    expect(save).toHaveBeenCalledTimes(2);
    expect(seen[0]).toContain("A");
    /* 第二份的整表里仍有 A —— 它以前一次成功落盘的结果为基线，
     * 不会拿组件 state 里那份还没刷新的旧注册表把 A 抹掉。 */
    expect(seen[1]).toContain("A");
    expect(seen[1]).toContain("B");
  });

  it("一份失败不拖垮后续草稿的提交", async () => {
    const save = vi
      .fn<(contracts: Array<ModeContract>) => Promise<void>>()
      .mockRejectedValueOnce(new Error("写入失败"))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractSaveQueue(save, [], vi.fn()));

    await act(async () => {
      const first = result.current.enqueue(contract("A"));
      const second = result.current.enqueue(contract("B"));
      await Promise.all([first, second]);
    });

    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.failedDrafts.has("A")).toBe(true);
    expect(result.current.failedDrafts.has("B")).toBe(false);
  });
});

describe("整表基线与外部注册表同步", () => {
  it("保存一次 → 外部还原默认（注册表变化）→ 改另一模式保存，不把旧覆盖写回", async () => {
    const savedA: ModeContract = {
      mode: "T2I",
      inputs: ["prompt", "negative"],
      required: ["prompt"],
    };
    const restoredA: ModeContract = { mode: "T2I", inputs: ["prompt"], required: ["prompt"] };
    const b = contract("I2I");
    const seen: Array<Array<ModeContract>> = [];
    const save = vi.fn((all: Array<ModeContract>) => {
      seen.push(all);
      return Promise.resolve();
    });
    const { result, rerender } = renderHook(
      ({ registry }: { registry: Array<ModeContract> }) =>
        useModeContractSaveQueue(save, registry, vi.fn()),
      { initialProps: { registry: [savedA, b] } },
    );
    await act(async () => {
      await result.current.enqueue(savedA);
    });
    rerender({ registry: [restoredA, b] });
    const changedB: ModeContract = { ...b, inputs: ["prompt", "reference-image-1"] };
    await act(async () => {
      await result.current.enqueue(changedB);
    });
    const last = seen.at(-1) ?? [];
    expect(last.find((c) => c.mode === "T2I")?.inputs).toEqual(["prompt"]);
    expect(last.find((c) => c.mode === "I2I")?.inputs).toEqual(["prompt", "reference-image-1"]);
  });

  it("整表操作失败返回失败原因且不进基线，后续草稿仍能保存", async () => {
    const save = vi
      .fn<(contracts: Array<ModeContract>) => Promise<void>>()
      .mockRejectedValueOnce(new Error("磁盘满"))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractSaveQueue(save, [contract("I2I")], vi.fn()));
    await act(async () => {
      const outcome = await result.current.enqueueRegistryResult((base) => [
        ...base,
        { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
      ]);
      expect(outcome).toEqual({ error: "磁盘满", ok: false });
    });
    expect(result.current.lastError).toContain("磁盘满");
    await act(async () => {
      const all = await result.current.enqueue(contract("T2I"));
      expect(all?.some((c) => c.mode === "T2I")).toBe(true);
    });
    expect(save).toHaveBeenCalledTimes(2);
  });
});
