// @vitest-environment happy-dom
/**
 * 切模式自动保存的行为判据（ISSUE #5746）：复现「保存失败后旧草稿被
 * 新模式顶掉、用户无从找回」这一缺陷。队列本身的状态机另见
 * `use-mode-contract-save-queue.test.ts`。
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { saveMock } = vi.hoisted(() => ({
  saveMock: vi.fn<(contracts: Array<{ inputs: Array<string>; mode: string }>) => Promise<void>>(),
}));

vi.mock("./use-mode-contracts", () => ({
  useModeContracts: () => ({
    contracts: [
      { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
      { mode: "I2I", inputs: ["prompt"], required: ["prompt"] },
    ],
    configured: [
      { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
      { mode: "I2I", inputs: ["prompt"], required: ["prompt"] },
    ],
    loading: false,
    save: saveMock,
    resetToDefault: vi.fn((mode: string) =>
      Promise.resolve({ mode, inputs: ["prompt"], required: ["prompt"] }),
    ),
    saving: false,
    resetting: false,
    refetch: vi.fn(),
  }),
}));

import { useModeContractEditor } from "./use-mode-contract-editor";

/** act 里只触发入队、不直接 await：补一个微任务让队列的 Promise 链跑完。 */
const settle = async (run: () => void) => {
  await act(async () => {
    run();
    await Promise.resolve();
  });
};

beforeEach(() => {
  saveMock.mockReset();
  saveMock.mockResolvedValue(undefined);
});

describe("切模式不丢草稿（#5746）", () => {
  it("保存失败后切走再切回，旧草稿与失败原因都还在", async () => {
    saveMock.mockRejectedValueOnce(new Error("写入失败"));
    const { result } = renderHook(() => useModeContractEditor());

    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    expect(result.current.draft?.inputs).toContain("negative");
    expect(result.current.dirty).toBe(true);

    /* 切到 I2I 会触发旧草稿入队；该次保存失败。 */
    await settle(() => {
      result.current.selectMode("I2I");
    });
    expect(result.current.mode).toBe("I2I");

    /* 切回 T2I：还原的是那份失败草稿，不是生效值；失败原因可见。 */
    await settle(() => {
      result.current.selectMode("T2I");
    });
    expect(result.current.draft?.inputs).toContain("negative");
    expect(result.current.saveError).toContain("写入失败");
  });

  it("重试用的是还原的失败草稿，成功后失败原因消失", async () => {
    saveMock.mockRejectedValueOnce(new Error("写入失败"));
    const { result } = renderHook(() => useModeContractEditor());

    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    await settle(() => {
      result.current.selectMode("I2I");
    });
    await settle(() => {
      result.current.selectMode("T2I");
    });

    await act(async () => {
      await result.current.save();
    });
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(result.current.saveError).toBeNull();
    const saved = saveMock.mock.calls[1]?.[0];
    expect(saved?.find((c) => c.mode === "T2I")?.inputs).toContain("negative");
  });

  /* ISSUE #5879 的现场：点「还原默认」回到默认之后，「最近变更」还挂着
   * 「删除 1」—— 那笔读数是上一版的事，草稿已经换了一版。 */
  it("还原默认后「最近变更」归零（不再挂着上一版的删除 1）", async () => {
    const { result } = renderHook(() => useModeContractEditor());

    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    expect(result.current.lastChange?.added).toEqual(["negative"]);

    await settle(() => {
      void result.current.resetToDefault();
    });

    expect(result.current.draft?.inputs).toEqual(["prompt"]);
    expect(result.current.lastChange).toBeNull();
  });

  it("切到另一个模式时上一笔摘要不跟过去", () => {
    const { result } = renderHook(() => useModeContractEditor());

    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    expect(result.current.lastChange).not.toBeNull();

    act(() => {
      result.current.selectMode("I2I");
    });
    expect(result.current.lastChange).toBeNull();
  });
});

describe("契约的尺寸来源设置（sizeSource）", () => {
  it("选定可用来源后写进草稿；来源口不存在时不写（只列本契约里的图片口）", () => {
    const { result } = renderHook(() => useModeContractEditor());
    act(() => {
      result.current.selectMode("T2I");
    });
    /* T2I 契约里只有 prompt：没有图片口 → 选来源被拒（保持未声明）。 */
    act(() => {
      result.current.setSizeSource("first-frame");
    });
    expect(result.current.draft?.sizeSource).toBeUndefined();

    act(() => {
      result.current.appendInput("first-frame");
    });
    act(() => {
      result.current.setSizeSource("first-frame");
    });
    expect(result.current.draft?.sizeSource).toBe("first-frame");

    /* null = 清掉声明（回到「尺寸由外部传入」）。 */
    act(() => {
      result.current.setSizeSource(null);
    });
    expect(result.current.draft?.sizeSource).toBeUndefined();
  });

  it("删掉来源口时同步清掉 sizeSource，不留悬空引用", () => {
    const { result } = renderHook(() => useModeContractEditor());
    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("first-frame");
    });
    act(() => {
      result.current.setSizeSource("first-frame");
    });
    expect(result.current.draft?.sizeSource).toBe("first-frame");

    act(() => {
      result.current.removeInput("first-frame");
    });
    expect(result.current.draft?.sizeSource).toBeUndefined();
  });
});

describe("批量操作与失败隔离", () => {
  it("其它模式保存失败时当前正常模式不显示保存失败，失败模式单独可查", async () => {
    saveMock.mockReset();
    saveMock.mockRejectedValueOnce(new Error("写入失败")).mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractEditor());
    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    await settle(() => {
      result.current.selectMode("I2I");
    });
    expect(result.current.mode).toBe("I2I");
    act(() => {
      result.current.appendInput("negative");
    });
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.saveError).toBeNull();
    expect(result.current.failedModes).toContain("T2I");
    expect(result.current.failedModes).not.toContain("I2I");
  });

  it("批量还原包含当前模式：清掉未落盘草稿并保存成品默认", async () => {
    saveMock.mockReset();
    saveMock.mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractEditor());
    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    await act(async () => {
      await result.current.resetModes(["T2I"]);
    });
    const last = saveMock.mock.calls.at(-1)?.[0];
    expect(last?.find((c) => c.mode === "T2I")?.inputs).toEqual(["prompt"]);
    expect(result.current.draft?.inputs).toEqual(["prompt"]);
    expect(result.current.dirty).toBe(false);
  });

  it("有待保存草稿时批量应用：队列串行，后续自动保存不覆盖批量结果", async () => {
    saveMock.mockReset();
    saveMock.mockResolvedValue(undefined);
    const { result } = renderHook(() => useModeContractEditor());
    act(() => {
      result.current.selectMode("T2I");
    });
    act(() => {
      result.current.appendInput("negative");
    });
    await act(async () => {
      await result.current.applyToModes(["I2I"]);
    });
    let last = saveMock.mock.calls.at(-1)?.[0];
    expect(last?.find((c) => c.mode === "I2I")?.inputs).toContain("negative");

    await act(async () => {
      await result.current.save();
    });
    last = saveMock.mock.calls.at(-1)?.[0];
    expect(last?.find((c) => c.mode === "I2I")?.inputs).toContain("negative");
    expect(last?.find((c) => c.mode === "T2I")?.inputs).toContain("negative");
  });
});
