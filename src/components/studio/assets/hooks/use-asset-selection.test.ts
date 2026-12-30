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
    /* 列表投影随行下发（ISSUE #6623）：夹具按服务端真实形状给值；无序列元数据 ⇒ null。 */
    spriteFrame: null,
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

  it("选择已加载只加传入的可见项，不冒充整个资产库", () => {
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

  it("remove 只删给定 id，其余选择保留", () => {
    const { result } = renderHook(() => useAssetSelection([A, B, C], "public:character", true));
    act(() => {
      result.current.selectAll([A, B, C]);
    });
    act(() => {
      result.current.remove(["a", "c"]);
    });
    expect(result.current.selectedIds).toEqual(["b"]);
    /* 批量删除里没被删掉的失败项继续留在选择集里。 */
    act(() => {
      result.current.remove(["nope"]);
    });
    expect(result.current.selectedIds).toEqual(["b"]);
  });

  it("选择已加载跨搜索累加（ISSUE #6068：刻意设计，界面按「其中 M 份不在当前列表」披露）", () => {
    /* #6068 定案：保留快照累加语义（与历史页「选择已加载 / 选择筛选结果」里
     * 「已加载」一档同型），不在 hook 里清空 —— 两次「选择已加载」的并集是
     * 期望行为，由批量条的披露行告知用户，而不是悄悄换成清空型。 */
    const { result, rerender } = renderHook(
      ({ items }) => useAssetSelection(items, "public:character", false),
      { initialProps: { items: [A, B] } },
    );
    act(() => {
      result.current.selectAll([A, B]);
    });
    /* 换搜索词：可见面只剩 C —— 再点一次「选择已加载」是累加，不是替换。 */
    rerender({ items: [C] });
    act(() => {
      result.current.selectAll([C]);
    });
    expect(result.current.selectedCount).toBe(3);
    expect(result.current.selectedIds).toEqual(["a", "b", "c"]);
    /* 界面披露要的那两个数：总数 3、其中 2 份不在当前列表（C 之外的 a/b）。 */
    expect(result.current.selectedOutsideCount).toBe(2);
  });
});
