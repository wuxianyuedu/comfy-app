// 选择模式的集合级动作（#5815）：全选当前 / 反选 / 清空与计数。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CharacterBulkBar } from "./CharacterBulkBar";

afterEach(cleanup);

describe("CharacterBulkBar", () => {
  it("显示已选 / 当前结果数，三个动作各自回调", () => {
    const onSelectAll = vi.fn();
    const onInvert = vi.fn();
    const onClear = vi.fn();
    render(
      <CharacterBulkBar
        onClear={onClear}
        onInvert={onInvert}
        onSelectAll={onSelectAll}
        selectedCount={3}
        visibleCount={10}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("已选 3 / 当前 10");
    fireEvent.click(screen.getByRole("button", { name: "全选当前" }));
    fireEvent.click(screen.getByRole("button", { name: "反选" }));
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    expect(onInvert).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("没有选中时清空禁用", () => {
    render(
      <CharacterBulkBar
        onClear={vi.fn()}
        onInvert={vi.fn()}
        onSelectAll={vi.fn()}
        selectedCount={0}
        visibleCount={4}
      />,
    );
    expect(screen.getByRole("button", { name: "清空" })).toBeDisabled();
  });
});
