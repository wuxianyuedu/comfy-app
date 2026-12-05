// @vitest-environment happy-dom
// 资产库多选（#5811）：点选 / Shift 连选 / 全选当前筛选 / 跨搜索保留 / 完整列表剔除失效 id。
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AssetRow } from "./use-asset-library";
import { useAssetSelection } from "./use-asset-selection";

function row(id: string): AssetRow {
  return {
    category: "character",
    createdAt: "2026-01-01T00:00:00.000Z",
    hasParams: true,
    height: 1024,
    id,
    localPath: `/api/generated/${id}.png`,
    mediaType: "image",
    name: id,
    projectId: null,
    prompt: id,
    scope: "public",
    subdir: null,
    width: 1024,
  };
}

const A = row("a");
const B = row("b");
const C = row("c");

describe("useAssetSelection（#5811）", () => {
  it("普通点击切换选中；selectedCount / selectedIds 同步", () => {
    const { result } = renderHook(() => useAssetSelection([A, B, C], "public:character", true));
    act(() => {
      result.current.toggle(A, false);
    });
    expect(result.current.isSelected("a")).toBe(true);
    expect(result.current.selectedIds).toEqual(["a"]);

    act(() => {
      result.current.toggle(A, false);
    });
    expect(result.current.isSelected("a")).toBe(false);
    expect(result.current.selectedCount).toBe(0);
  });

  it("Shift 从起点连选到当前项", () => {
    const { result } = renderHook(() => useAssetSelection([A, B, C], "public:character", true));
    act(() => {
      result.current.toggle(A, false);
    });
    act(() => {
      result.current.toggle(C, true);
    });
    expect(result.current.selectedIds).toEqual(["a", "b", "c"]);
  });

  it("全选当前筛选只加传入的可见项，不冒充整个资产库", () => {
    const { result } = renderHook(() => useAssetSelection([A, B, C], "public:character", true));
    act(() => {
      result.current.selectAll([B]);
    });
    expect(result.current.selectedIds).toEqual(["b"]);
  });

  it("换分类 / 归属（key 变化）即视为空选择，切回来也不复活", () => {
    const { result, rerender } = renderHook(({ key }) => useAssetSelection([A, B], key, true), {
      initialProps: { key: "public:character" },
    });
    act(() => {
      result.current.toggle(A, false);
    });
    rerender({ key: "public:reference" });
    expect(result.current.selectedCount).toBe(0);
    rerender({ key: "public:character" });
    expect(result.current.selectedCount).toBe(0);
  });

  it("完整列表下剔除已消失的 id；搜索态保留被过滤掉的选中项", () => {
    const { result, rerender } = renderHook(
      ({ authoritative, items }) => useAssetSelection(items, "public:character", authoritative),
      { initialProps: { authoritative: true, items: [A, B, C] } },
    );
    act(() => {
      result.current.selectAll([A, B, C]);
    });
    expect(result.current.selectedCount).toBe(3);

    /* 搜索态：列表只剩 B，但 A/C 仍算已选。 */
    rerender({ authoritative: false, items: [B] });
    expect(result.current.selectedCount).toBe(3);

    /* 回到完整列表且 A/C 已不存在 → 自动剔除。 */
    rerender({ authoritative: true, items: [B] });
    expect(result.current.selectedIds).toEqual(["b"]);
  });
});
