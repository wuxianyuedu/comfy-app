import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useStableByContent } from "./use-stable-by-content";

describe("useStableByContent", () => {
  it("同内容的新对象保持上一次引用", () => {
    const { result, rerender } = renderHook(({ value }) => useStableByContent(value), {
      initialProps: { value: { a: 1, b: [2, 3] } as Record<string, unknown> },
    });
    const first = result.current;
    rerender({ value: { a: 1, b: [2, 3] } });
    expect(result.current).toBe(first);
  });

  it("内容真的变了才换新引用", () => {
    const { result, rerender } = renderHook(({ value }) => useStableByContent(value), {
      initialProps: { value: { a: 1 } as Record<string, unknown> },
    });
    const first = result.current;
    rerender({ value: { a: 2 } });
    expect(result.current).not.toBe(first);
    expect(result.current).toEqual({ a: 2 });
  });
});
