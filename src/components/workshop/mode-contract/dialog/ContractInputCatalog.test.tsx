import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContractInputCatalog } from "./ContractInputCatalog";

afterEach(cleanup);

describe("自定义参数重名校验", () => {
  it("已有预制口 / 自定义口同名时禁用提交并显示名称已存在", () => {
    const onAddCustom = vi.fn();
    render(
      <ContractInputCatalog
        customInputs={[{ id: "custom-text-1", kind: "text", label: "风格" }]}
        inputs={["prompt", "custom-text-1"]}
        onAddCustom={onAddCustom}
        onAddPredefined={vi.fn()}
        onRemoveCustom={vi.fn()}
        onRenameCustom={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "＋ 新增自定义参数" }));
    const nameInput = screen.getByRole("textbox", { name: "自定义参数名称" });
    fireEvent.change(nameInput, { target: { value: "提示词" } });
    expect(screen.getByRole("alert").textContent).toContain("名称已存在");
    expect(screen.getByRole("button", { name: "添加" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(nameInput, { target: { value: "风格" } });
    expect(screen.getByRole("button", { name: "添加" }).hasAttribute("disabled")).toBe(true);
    expect(onAddCustom).not.toHaveBeenCalled();
  });
});
