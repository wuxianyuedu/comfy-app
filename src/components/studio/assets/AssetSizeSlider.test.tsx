// 资产大小滑块的方向语义（ISSUE #5923）：± 按钮的 aria-label 说的是「卡片大小」，
// 档位顺序却是「大图 → 标准 → 小图」，两套口径同向才算对。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AssetSizeSlider } from "./AssetSizeSlider";

afterEach(cleanup);

describe("AssetSizeSlider 档位方向（#5923）", () => {
  it("「放大卡片」把标准档推到大图", () => {
    const onChange = vi.fn();
    render(<AssetSizeSlider onChange={onChange} size="standard" />);
    fireEvent.click(screen.getByRole("button", { name: "放大卡片" }));
    expect(onChange).toHaveBeenCalledWith("large");
  });

  it("「缩小卡片」把标准档推到小图", () => {
    const onChange = vi.fn();
    render(<AssetSizeSlider onChange={onChange} size="standard" />);
    fireEvent.click(screen.getByRole("button", { name: "缩小卡片" }));
    expect(onChange).toHaveBeenCalledWith("small");
  });

  it("两端按钮在对侧禁用：大图时不能再放大，小图时不能再缩小", () => {
    const onChange = vi.fn();
    const { rerender } = render(<AssetSizeSlider onChange={onChange} size="large" />);
    expect(screen.getByRole("button", { name: "放大卡片" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "缩小卡片" })).not.toBeDisabled();

    rerender(<AssetSizeSlider onChange={onChange} size="small" />);
    expect(screen.getByRole("button", { name: "缩小卡片" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "放大卡片" })).not.toBeDisabled();
  });

  it("滑杆仍按三档顺序：右移一档 = 小图", () => {
    const onChange = vi.fn();
    render(<AssetSizeSlider onChange={onChange} size="standard" />);
    fireEvent.change(screen.getByRole("slider", { name: "卡片大小" }), { target: { value: "2" } });
    expect(onChange).toHaveBeenCalledWith("small");
  });
});
