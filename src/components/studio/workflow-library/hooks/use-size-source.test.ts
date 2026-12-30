/**
 * 编辑对外参数页「图片卡作为视频 / 图片尺寸」开关的写入判据：写
 * `paramMap.sizeSource.mode:<模式>` 的 `from`，取值即被点亮的图片口；
 * 生效来源只读工作流自己的 paramMap（模式契约不声明尺寸来源）。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useSizeSource } from "./use-size-source";

describe("useSizeSource", () => {
  it("视频类打开写 from: first-frame，关闭清掉该模式声明，措辞「作为视频尺寸」", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        effectiveMode: "FLF2VA",
        effectiveParamMap: {},
      }),
    );
    expect(result.current.sizeSource).toBeNull();
    expect(result.current.toggleLabel).toBe("作为视频尺寸");

    act(() => {
      result.current.onSizeSourceChange("first-frame");
    });
    expect(commitParamMap.mock.calls[0]?.[0]).toEqual({
      sizeSource: { "mode:FLF2VA": { from: "first-frame" } },
    });

    act(() => {
      result.current.onSizeSourceChange(null);
    });
    expect(commitParamMap.mock.calls[1]?.[0]).toEqual({});
  });

  it("视频类模式切换来源（互斥覆盖同一模式声明）", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        effectiveMode: "I2V",
        effectiveParamMap: { sizeSource: { "mode:I2V": { from: "first-frame" } } },
      }),
    );
    expect(result.current.toggleLabel).toBe("作为视频尺寸");
    expect(result.current.sizeSource).toBe("first-frame");
    act(() => {
      result.current.onSizeSourceChange("last-frame");
    });
    expect(commitParamMap.mock.calls[0]?.[0]).toEqual({
      sizeSource: { "mode:I2V": { from: "last-frame" } },
    });
  });

  it("生图类模式同样可写参考图来源，措辞「作为图片尺寸」", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        effectiveMode: "I2I",
        effectiveParamMap: {},
      }),
    );
    expect(result.current.toggleLabel).toBe("作为图片尺寸");
    act(() => {
      result.current.onSizeSourceChange("reference-image");
    });
    expect(commitParamMap.mock.calls[0]?.[0]).toEqual({
      sizeSource: { "mode:I2I": { from: "reference-image" } },
    });
  });

  it("没有模式时写入是空操作（不产生无归属的尺寸来源声明）", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        effectiveMode: null,
        effectiveParamMap: {},
      }),
    );
    act(() => {
      result.current.onSizeSourceChange("reference-image");
    });
    expect(commitParamMap).not.toHaveBeenCalled();
  });
});
