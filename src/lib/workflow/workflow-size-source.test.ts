import { describe, expect, it } from "vitest";

import {
  preferredSizeSourceFor,
  resolveSizeSource,
  SIZE_SOURCE_VALUES,
  sizeSourceAvailableIn,
  sizeSourceForMode,
  withSizeSource,
  type SizeSource,
} from "./workflow-size-source";

describe("尺寸来源绑定", () => {
  it("没有声明时返回 null（按现有口径由外部尺寸值驱动）", () => {
    expect(sizeSourceForMode(null, "T2I")).toBeNull();
    expect(sizeSourceForMode({}, "T2I")).toBeNull();
    expect(sizeSourceForMode({ sizeSource: {} }, "T2I")).toBeNull();
    expect(sizeSourceForMode(null, null)).toBeNull();
  });

  it("按模式读，别的模式的声明不串味", () => {
    const paramMap = withSizeSource({ paramMap: {}, mode: "I2I", from: "reference-image" });
    expect(sizeSourceForMode(paramMap, "I2I")).toBe("reference-image");
    expect(sizeSourceForMode(paramMap, "T2I")).toBeNull();
  });

  it("写入只动 sizeSource 命名空间，其余键原样保留", () => {
    const original = {
      source: { "mode:T2I": { prompt: "6::widget::text" } },
      referenceLoaders: { maxReferences: 3 },
      customMarker: "keep-me",
    };
    const next = withSizeSource({ paramMap: original, from: "reference-image", mode: "I2I" });
    expect(next).toEqual({
      ...original,
      sizeSource: { "mode:I2I": { from: "reference-image" } },
    });
    expect((original as Record<string, unknown>)["sizeSource"]).toBeUndefined();
  });

  it("删除后不留空壳", () => {
    const set = withSizeSource({ paramMap: {}, mode: "I2I", from: "reference-image" });
    const cleared = withSizeSource({ paramMap: set, mode: "I2I", from: null });
    expect(cleared).toEqual({});
  });

  it("畸形数据按没声明处理", () => {
    expect(sizeSourceForMode({ sizeSource: { "mode:I2I": "bad" } }, "I2I")).toBeNull();
    expect(sizeSourceForMode({ sizeSource: { "mode:I2I": { from: "other" } } }, "I2I")).toBeNull();
  });

  it("词表统一：三种来源都读写（首帧 / 尾帧 / 参考图）", () => {
    for (const from of SIZE_SOURCE_VALUES) {
      const paramMap = withSizeSource({ paramMap: {}, mode: "FLF2VA", from });
      expect(sizeSourceForMode(paramMap, "FLF2VA")).toBe(from);
    }
  });

  it("旧值 `reference-image` 行为不变（既有数据照读）", () => {
    expect(
      sizeSourceForMode({ sizeSource: { "mode:I2I": { from: "reference-image" } } }, "I2I"),
    ).toBe("reference-image");
  });
});

describe("resolveSizeSource：工作流级覆盖 > 模式契约默认 > 不声明", () => {
  it("三层优先级", () => {
    /* ① 都没声明 → null（尺寸由外部传入） */
    expect(resolveSizeSource({ contractSizeSource: null, mode: "T2I", paramMap: {} })).toBeNull();
    /* ② 只有契约声明 → 用契约的模式级默认 */
    expect(
      resolveSizeSource({ contractSizeSource: "first-frame", mode: "FLF2VA", paramMap: {} }),
    ).toBe("first-frame");
    /* ③ 工作流级个别覆盖压过契约 */
    expect(
      resolveSizeSource({
        contractSizeSource: "reference-image",
        mode: "I2I",
        paramMap: withSizeSource({ paramMap: {}, mode: "I2I", from: "reference-image" }),
      }),
    ).toBe("reference-image");
    expect(
      resolveSizeSource({
        contractSizeSource: "reference-image",
        mode: "FLF2VA",
        paramMap: withSizeSource({ paramMap: {}, mode: "FLF2VA", from: "first-frame" }),
      }),
    ).toBe("first-frame");
  });

  it("别的模式的覆盖不串味", () => {
    const paramMap = withSizeSource({ paramMap: {}, mode: "I2I", from: "reference-image" });
    expect(resolveSizeSource({ contractSizeSource: "first-frame", mode: "FLF2VA", paramMap })).toBe(
      "first-frame",
    );
  });

  it("契约侧非法值按没声明处理", () => {
    expect(
      resolveSizeSource({
        mode: "T2I",
        paramMap: null,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 运行期数据越界用例：故意给词表外的值
        contractSizeSource: "bad" as unknown as SizeSource,
      }),
    ).toBeNull();
  });
});

describe("契约里的可用图片口", () => {
  it("sizeSourceAvailableIn：来源口必须在本契约 inputs 里（参考图认带序号的槽）", () => {
    expect(sizeSourceAvailableIn(["prompt", "first-frame", "size"], "first-frame")).toBe(true);
    expect(sizeSourceAvailableIn(["prompt", "size"], "first-frame")).toBe(false);
    expect(sizeSourceAvailableIn(["prompt", "last-frame"], "last-frame")).toBe(true);
    expect(sizeSourceAvailableIn(["prompt", "reference-image-2"], "reference-image")).toBe(true);
    expect(sizeSourceAvailableIn(["prompt"], "reference-image")).toBe(false);
  });

  it("preferredSizeSourceFor：按词表偏好顺序取第一个可用来源，没有则 null", () => {
    expect(preferredSizeSourceFor(["prompt", "size"])).toBeNull();
    expect(preferredSizeSourceFor(["prompt", "reference-image", "size"])).toBe("reference-image");
    expect(preferredSizeSourceFor(["prompt", "last-frame", "first-frame"])).toBe("first-frame");
    expect(preferredSizeSourceFor(["prompt", "last-frame"])).toBe("last-frame");
  });
});
