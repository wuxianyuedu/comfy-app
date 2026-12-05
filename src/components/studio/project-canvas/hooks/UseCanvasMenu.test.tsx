// 画布建节点菜单的键盘入口（#5948）：Insert / Shift+F10 与右键同一份菜单，
// 输入框里不抢键，默认落点是视口中心。
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { viewportCenter } from "~/lib/project-canvas/canvas-helpers";
import { useCanvasMenu } from "./use-canvas-menu";

afterEach(cleanup);

function setup() {
  const setMenu = vi.fn();
  const setNodes = vi.fn();
  const hook = renderHook(() =>
    useCanvasMenu({
      menu: null,
      setMenu,
      setNodes,
      screenToFlowPosition: (point) => point,
    }),
  );
  return { ...hook, setMenu, setNodes };
}

describe("useCanvasMenu 的建节点入口（#5948）", () => {
  it("openAddMenu → 在视口中心开菜单（工具栏 / 空态按钮共用）", () => {
    const { result, setMenu } = setup();
    act(() => {
      result.current.openAddMenu();
    });
    expect(setMenu).toHaveBeenCalledWith(viewportCenter());
  });

  it("Insert / Shift+F10 → 打开同一份菜单", () => {
    const { setMenu } = setup();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Insert" }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true }));
    });
    expect(setMenu).toHaveBeenCalledTimes(2);
    expect(setMenu).toHaveBeenNthCalledWith(1, viewportCenter());
    expect(setMenu).toHaveBeenNthCalledWith(2, viewportCenter());
  });

  it("输入框里按 Insert 不抢键（节点文本域 / 表单不受影响）", () => {
    const { setMenu } = setup();
    const input = document.createElement("input");
    document.body.append(input);

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Insert" }));
    });

    expect(setMenu).not.toHaveBeenCalled();
    input.remove();
  });
});
