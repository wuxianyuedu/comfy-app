/**
 * SizePresetTableModal 的页脚主次（#5987 P1）：这一屏每个格子的 onChange 已即时落盘、
 * 页脚也写「改动即时生效」，所以没有需要「提交」的动作——原先唯一的实心按钮「完成」
 * 名不副实（会让人误以为不点就丢）。现降为 ghost 并改名「关闭」。
 *
 * 只验弹窗壳的主次，不重测表格本身（表格 / 恢复默认口径在 #3948 已定）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mockState = vi.hoisted(() => ({
  retryPersist: vi.fn(),
  saveError: null as string | null,
}));

vi.mock("./hooks/use-size-preset-table", () => ({
  useSizePresetTable: () => ({
    defaults: { image: {}, video: {} },
    isModified: () => false,
    resetScene: vi.fn(),
    retryPersist: mockState.retryPersist,
    saveError: mockState.saveError,
    setDims: vi.fn(),
    table: { image: {}, video: {} },
  }),
}));

import { SizePresetTableModal } from "./SizePresetTableModal";

afterEach(() => {
  cleanup();
  mockState.saveError = null;
  mockState.retryPersist.mockClear();
});

describe("SizePresetTableModal — 页脚不再有骗人的实心「完成」（#5987 P1）", () => {
  it("落盘失败时常驻错误 + 重试，不显示「已改 N 格」背书（#6114）", () => {
    mockState.saveError = "磁盘只读";
    render(<SizePresetTableModal onClose={vi.fn()} />);
    expect(screen.getByText("尺寸配置表保存失败")).toBeTruthy();
    expect(screen.getByText(/本次改动未落盘：磁盘只读/)).toBeTruthy();
    expect(screen.queryByText(/已改 \d+ 格/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    expect(mockState.retryPersist).toHaveBeenCalledTimes(1);
  });

  it("页脚按钮是「关闭」且不是实心主按钮；不再有「完成」", () => {
    render(<SizePresetTableModal onClose={vi.fn()} />);
    const close = screen
      .getAllByRole("button", { name: "关闭" })
      .find((button) => !button.className.includes("absolute"));
    if (close === undefined) {
      throw new Error("页脚关闭按钮不存在");
    }
    /* ghost：不带 primary-solid 的实心底色。 */
    expect(close.className).not.toContain("bg-primary-500");
    expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
    /* 自动保存说明仍在，用户知道改动即时生效。 */
    expect(screen.getByText(/改动即时生效并记住/)).toBeTruthy();
  });
});
