/**
 * 命令面板当前只提供视图切换（#5971）：锁住文案承诺、当前视图置顶/标记，
 * 以及命令项后代图标的统一尺寸；真实浏览器的计算样式另由交付前核对验证。
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CommandPalette } from "./CommandPalette";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    class ResizeObserverStub {
      observe() {
        void 0;
      }
      unobserve() {
        void 0;
      }
      disconnect() {
        void 0;
      }
    }
    Reflect.set(globalThis, "ResizeObserver", ResizeObserverStub);
  }
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {
      void 0;
    };
  }
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {
        void 0;
      },
      removeListener() {
        void 0;
      },
      addEventListener() {
        void 0;
      },
      removeEventListener() {
        void 0;
      },
      dispatchEvent() {
        return false;
      },
    });
  }
});

afterEach(cleanup);

function renderPalette(active: Parameters<typeof CommandPalette>[0]["active"] = "models") {
  const onSelect = vi.fn();
  const onOpenChange = vi.fn();
  render(<CommandPalette active={active} onOpenChange={onOpenChange} onSelect={onSelect} open />);
  return { onOpenChange, onSelect };
}

describe("CommandPalette 视图语义（#5971）", () => {
  it("标题、说明与占位只承诺实际提供的视图切换", () => {
    renderPalette();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("切换视图")).toBeInTheDocument();
    expect(screen.getByText("搜索并切换到某个视图")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("搜索视图…")).toBeInTheDocument();
    expect(screen.queryByText("全局命令")).not.toBeInTheDocument();
  });

  it("当前视图置顶，并带 aria-current、checked 与可见勾选态", () => {
    renderPalette("models");

    const options = screen.getAllByRole("option");
    const current = screen.getByRole("option", { name: "模型" });
    expect(options[0]).toBe(current);
    expect(current).toHaveAttribute("aria-current", "page");
    expect(current).toHaveAttribute("data-checked", "true");
    expect(current.querySelector("svg.lucide-check")).toHaveClass(
      "group-data-[checked=true]/command-item:opacity-100",
    );

    const home = screen.getByRole("option", { name: "首页" });
    expect(home).not.toHaveAttribute("aria-current");
    expect(home).toHaveAttribute("data-checked", "false");
  });

  it("每个命令项都把后代导航图标统一为 16px，线宽走 lucide 默认 2（不再用 CSS 覆盖）", () => {
    renderPalette();

    for (const option of screen.getAllByRole("option")) {
      expect(option).toHaveClass("[&_svg]:size-4!");
      expect(option).not.toHaveClass("[&_svg]:stroke-2!");
      const icons = option.querySelectorAll("svg");
      expect(icons.length).toBeGreaterThan(0);
      for (const icon of icons) {
        expect(icon.getAttribute("stroke-width")).toBe("2");
      }
    }
  });

  it("空结果说明面板不含命令，并给出侧栏与 Esc 两条出路", async () => {
    renderPalette();

    fireEvent.change(screen.getByPlaceholderText("搜索视图…"), {
      target: { value: "不存在的视图 xyz" },
    });

    expect(
      await screen.findByText("没有匹配的视图。试试侧栏里的名字，或按 Esc 关闭。"),
    ).toBeInTheDocument();
  });
});
