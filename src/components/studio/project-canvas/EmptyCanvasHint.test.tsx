// 画布空态（#5948）：三句话齐全（是什么 / 为什么空 / 下一步）、下一步可点；
// 加载态用节点形状的骨架，不再用居中大卡片 + 转圈替代画布结构。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EmptyCanvasHint } from "./EmptyCanvasHint";

afterEach(cleanup);

describe("EmptyCanvasHint 的空画布引导（#5948）", () => {
  it("三句话齐全，且「添加第一个节点」可点并回抛", () => {
    const onAddNode = vi.fn();
    render(<EmptyCanvasHint loading={false} onAddNode={onAddNode} />);

    expect(screen.getByText("这是一个还没有节点的画布")).toBeTruthy();
    expect(screen.getByText("新建项目或清空画布后，画布都会从这一步开始。")).toBeTruthy();
    expect(screen.getByText(/也可以右键画布任意位置/)).toBeTruthy();

    const action = screen.getByRole("button", { name: "添加第一个节点" });
    expect(action.className).toContain("pointer-events-auto");
    fireEvent.click(action);
    expect(onAddNode).toHaveBeenCalledTimes(1);
  });

  it("行内 sparkles 图标走 16px 档", () => {
    const { container } = render(<EmptyCanvasHint loading={false} onAddNode={vi.fn()} />);
    /* 按钮里的 Plus 也走 size-4 视觉档、但 width 属性是 lucide 默认 24；
     * 这里只钉文本流里那枚 sparkles。 */
    const icon = container.querySelector('svg[class*="sparkles"]');
    expect(icon?.getAttribute("width")).toBe("16");
  });
});

describe("EmptyCanvasHint 的加载态（#5948）", () => {
  it("使用同形节点骨架而不是居中转圈大卡片", () => {
    const { container } = render(<EmptyCanvasHint loading onAddNode={vi.fn()} />);

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText("加载中…")).toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(3);
  });
});
