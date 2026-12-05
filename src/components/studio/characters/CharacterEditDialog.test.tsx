/**
 * 新建角色弹窗的两步形态（#6107，规范 03 §3.16.2 第 6 条）：
 * 第一屏只问用途 / 风格方向，长文本框在第二步；编辑没有第一步。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CharacterEditDialog } from "./CharacterEditDialog";

afterEach(cleanup);

describe("CharacterEditDialog 两步新建（#6107）", () => {
  it("新建第一屏没有长文本框：只有用途 / 风格方向两题", () => {
    render(<CharacterEditDialog onClose={vi.fn()} onSubmit={vi.fn()} open pending={false} />);

    expect(screen.getByRole("radiogroup", { name: "角色用途" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "风格方向" })).toBeTruthy();
    expect(screen.queryByLabelText("角色详细描述")).toBeNull();
    expect(screen.queryByLabelText("角色名")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "下一步：填写档案" }));
    expect(screen.getByLabelText("角色详细描述")).toBeTruthy();
    expect(screen.getByLabelText("角色名")).toBeTruthy();
    /* 用途「主角」在第二步预填原型建议（用户可改）。 */
    expect(screen.getByLabelText("原型或职业")).toHaveValue("主角");

    fireEvent.click(screen.getByRole("button", { name: "← 上一步" }));
    expect(screen.queryByLabelText("角色详细描述")).toBeNull();
  });

  it("编辑没有第一步：已有档案直接给全字段", () => {
    render(
      <CharacterEditDialog
        initial={{ archetype: "巫女", description: "旧描述", gender: "女", name: "小樱" }}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        open
        pending={false}
      />,
    );
    expect(screen.getByLabelText("角色详细描述")).toBeTruthy();
    expect(screen.queryByText("这个角色是干什么用的")).toBeNull();
  });

  it("名字与描述都填了才可提交，提交值去首尾空白", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<CharacterEditDialog onClose={vi.fn()} onSubmit={onSubmit} open pending={false} />);
    fireEvent.click(screen.getByRole("button", { name: "下一步：填写档案" }));

    expect(screen.getByRole("button", { name: "创建角色" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("角色名"), { target: { value: " 小樱 " } });
    fireEvent.change(screen.getByLabelText("角色详细描述"), { target: { value: " 银发 " } });
    fireEvent.click(screen.getByRole("button", { name: "创建角色" }));

    await expect
      .poll(() => onSubmit)
      .toHaveBeenCalledWith(expect.objectContaining({ description: "银发", name: "小樱" }));
  });
});
