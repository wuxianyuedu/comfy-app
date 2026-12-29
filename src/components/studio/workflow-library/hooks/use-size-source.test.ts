// @vitest-environment happy-dom
/**
 * 编辑对外参数页「尺寸来源开关」的写入判据：写 `paramMap.sizeSource.mode:<模式>`，
 * 取值跟着本契约里实际可用的图片口走（首帧图生视频写 `first-frame`，图生图写
 * `reference-image`），生效来源按「工作流级覆盖 > 模式契约默认」解析。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useSizeSource } from "./use-size-source";

describe("useSizeSource", () => {
  it("契约里只有首帧口：打开写 from: first-frame，关闭清掉该模式声明", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        contractInputs: ["prompt", "first-frame", "size"],
        contractSizeSource: null,
        effectiveMode: "FLF2VA",
        effectiveParamMap: {},
      }),
    );
    expect(result.current.sizeSource).toBeNull();
    expect(result.current.toggleSource).toBe("first-frame");

    act(() => {
      result.current.onSizeSourceChange(true);
    });
    expect(commitParamMap.mock.calls[0]?.[0]).toEqual({
      sizeSource: { "mode:FLF2VA": { from: "first-frame" } },
    });

    act(() => {
      result.current.onSizeSourceChange(false);
    });
    expect(commitParamMap.mock.calls[1]?.[0]).toEqual({});
  });

  it("图生图契约（参考图口）：「打开」写 reference-image（既有行为不变）", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        contractInputs: ["prompt", "reference-image", "size"],
        contractSizeSource: null,
        effectiveMode: "I2I",
        effectiveParamMap: {},
      }),
    );
    expect(result.current.toggleSource).toBe("reference-image");
    act(() => {
      result.current.onSizeSourceChange(true);
    });
    expect(commitParamMap.mock.calls[0]?.[0]).toEqual({
      sizeSource: { "mode:I2I": { from: "reference-image" } },
    });
  });

  it("模式契约声明了 sizeSource：开关带生效来源（不用先写工作流级覆盖）", () => {
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap: vi.fn(),
        contractInputs: ["prompt", "first-frame", "size"],
        contractSizeSource: "first-frame",
        effectiveMode: "FLF2VA",
        effectiveParamMap: {},
      }),
    );
    expect(result.current.sizeSource).toBe("first-frame");
  });

  it("没有模式时写入是空操作（不产生无归属的尺寸来源声明）", () => {
    const commitParamMap = vi.fn();
    const { result } = renderHook(() =>
      useSizeSource({
        commitParamMap,
        contractInputs: ["prompt", "reference-image"],
        contractSizeSource: null,
        effectiveMode: null,
        effectiveParamMap: {},
      }),
    );
    act(() => {
      result.current.onSizeSourceChange(true);
    });
    expect(commitParamMap).not.toHaveBeenCalled();
  });
});
