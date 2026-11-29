/**
 * 角色表演参考界面（ISSUE #5325）：地址设置 / 替换 / 清空的接线契约。
 * 折叠壳交给 Disclosure 自己的用例；这里只测内容体的行为，避开 hiddenUntilFound。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { PerformanceRefBody } from "./CharacterPerformanceRef";

const base = {
  name: "小满",
  onClear: vi.fn(),
  onDraftChange: vi.fn(),
  onSet: vi.fn(),
};

describe("PerformanceRefBody", () => {
  it("无表演参考时给地址输入与设置按钮", () => {
    const onSet = vi.fn();
    const onDraftChange = vi.fn();
    render(
      <PerformanceRefBody
        {...base}
        draftUrl="/api/generated/acting.mp4"
        onDraftChange={onDraftChange}
        onSet={onSet}
        url=""
      />,
    );
    expect(screen.getByRole("button", { name: "设置" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "清空" })).toBeNull();
    fireEvent.change(screen.getByLabelText("表演参考地址"), {
      target: { value: "/api/generated/other.mp4" },
    });
    expect(onDraftChange).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(onSet).toHaveBeenCalled();
    cleanup();
  });

  it("有表演参考时露出地址与替换 / 清空按钮", () => {
    const onClear = vi.fn();
    render(
      <PerformanceRefBody
        {...base}
        draftUrl=""
        onClear={onClear}
        url="/api/generated/acting.mp4"
      />,
    );
    expect(screen.getByText(/acting\.mp4/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "替换" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(onClear).toHaveBeenCalled();
  });
});
