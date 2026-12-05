import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { CanvasPanelToolbar } from "./CanvasPanelToolbar";

afterEach(cleanup);

/**
 * 画布面板工具条（素材库 / 历史记录）的悬停回归（ISSUE #1925）。
 * 这枚是开关而非单选 radio；`ghost` 自带 hover 会盖过原来没写 `hover:` 的选中档，
 * 划过当前打开项时紫色翻成灰底黑字（ISSUE #1423）。这里钉：选中档钉住悬停值，与常态同值。
 */
describe("CanvasPanelToolbar 打开面板的那一枚（ISSUE #1925）", () => {
  it("选中档同时钉住悬停底色与字色（不会被 ghost 的默认悬停档改写）", () => {
    render(<CanvasPanelToolbar active="materials" floating onSelect={vi.fn()} />);
    const tokens = new Set(screen.getByRole("button", { name: "素材库" }).className.split(/\s+/));
    /* 选中档 = 一档很淡的品牌调底 + 中性字（#5454 起不再铺品牌色当底）；
     * 关键的那一条仍在：选中档自己带 hover 覆盖，值就是常态值 —— 否则 ghost 的
     * 默认 `hover:*` 会在划过时把它翻成灰底黑字。 */
    expect(tokens.has("u-selection-tone")).toBe(true);
    expect(tokens.has("text-ink")).toBe(true);
    expect(tokens.has("hover:text-ink")).toBe(true);
  });

  it("未选中的那一枚不带选中态配色（区别仍读得出来）", () => {
    render(<CanvasPanelToolbar active="materials" floating onSelect={vi.fn()} />);
    const tokens = new Set(screen.getByRole("button", { name: "历史记录" }).className.split(/\s+/));
    expect(tokens.has("u-selection-tone")).toBe(false);
    expect(tokens.has("hover:bg-subtle")).toBe(true);
  });

  it("图标线宽统一走 lucide 默认 2（不再逐处写 1.8，§3.16.2 第 11 条）", () => {
    render(<CanvasPanelToolbar active={null} floating onSelect={vi.fn()} />);
    for (const name of ["素材库", "历史记录"]) {
      const strokeWidth = screen
        .getByRole("button", { name })
        .querySelector("svg")
        ?.getAttribute("stroke-width");
      expect(strokeWidth).toBe("2");
    }
  });
});
