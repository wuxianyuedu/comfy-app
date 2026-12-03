// @vitest-environment happy-dom
// 角色网格分页（#5814）：每页 60、越界页收口、筛选变化回到第一页。
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CHARACTER_PAGE_SIZE, useCharacterPaging } from "./use-character-paging";

afterEach(cleanup);

const items = Array.from({ length: 130 }, (_, index) => ({ id: String(index) }));

describe("useCharacterPaging", () => {
  it("首屏只切一页；下一页 / 上一页在页界内推进", () => {
    const { result } = renderHook(() => useCharacterPaging(items, "f"));
    expect(result.current.pageItems).toHaveLength(CHARACTER_PAGE_SIZE);
    expect(result.current.pageCount).toBe(3);

    act(() => {
      result.current.next();
    });
    expect(result.current.safePage).toBe(1);
    expect(result.current.pageItems[0]?.id).toBe("60");

    act(() => {
      result.current.next();
      result.current.next();
    });
    expect(result.current.safePage).toBe(2);
    expect(result.current.pageItems).toHaveLength(10);
  });

  it("筛选键变化回到第一页", () => {
    const { result, rerender } = renderHook(
      ({ filterKey }) => useCharacterPaging(items, filterKey),
      { initialProps: { filterKey: "a" } },
    );
    act(() => {
      result.current.next();
    });
    expect(result.current.safePage).toBe(1);
    rerender({ filterKey: "b" });
    expect(result.current.safePage).toBe(0);
  });
});
