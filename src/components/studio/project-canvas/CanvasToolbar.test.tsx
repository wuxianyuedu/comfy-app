// 画布浮动工具栏（#5948）：建节点有可见按钮与键盘入口，三枚文字动作不低于 24px。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CanvasToolbar } from "./CanvasToolbar";

afterEach(cleanup);

function renderToolbar(over: Partial<Parameters<typeof CanvasToolbar>[0]> = {}) {
  const onAddNode = vi.fn();
  render(
    <CanvasToolbar
      onAddNode={onAddNode}
      onClear={vi.fn()}
      onExport={vi.fn()}
      onFitView={vi.fn()}
      {...over}
    />,
  );
  return { onAddNode };
}

describe("CanvasToolbar 的建节点入口（#5948）", () => {
  it("可见「添加节点」按钮，点击打开菜单，并声明键盘快捷键", () => {
    const { onAddNode } = renderToolbar();
    const add = screen.getByRole("button", { name: "添加节点" });
    expect(add.getAttribute("aria-keyshortcuts")).toBe("Insert Shift+F10");
    fireEvent.click(add);
    expect(onAddNode).toHaveBeenCalledTimes(1);
  });

  it("三枚文字动作都有 24px 命中区；清空与另两枚留出间距", () => {
    renderToolbar();
    for (const name of ["适应视图", "导出 JSON", "清空画布"]) {
      expect(screen.getByRole("button", { name }).className).toContain("min-h-6");
    }
    expect(screen.getByRole("button", { name: "清空画布" }).className).toContain("ml-2");
  });
});
