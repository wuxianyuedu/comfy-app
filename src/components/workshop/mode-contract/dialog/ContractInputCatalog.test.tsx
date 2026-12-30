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

describe("参考图槽与自定义参数表单", () => {
  const baseProps = {
    customInputs: [] as [],
    inputs: ["prompt", "reference-image-1"],
    onAddCustom: vi.fn(),
    onRemoveCustom: vi.fn(),
    onRenameCustom: vi.fn(),
  };

  it("已有 reference-image-1 时参考图 chip 仍可点并显示已有数量", () => {
    const onAddPredefined = vi.fn();
    render(<ContractInputCatalog {...baseProps} onAddPredefined={onAddPredefined} />);
    const chip = screen.getByRole("radio", { name: /参考图.*已有 1 个，点击追加/ });
    expect(chip.hasAttribute("disabled")).toBe(false);
    fireEvent.click(chip);
    expect(onAddPredefined).toHaveBeenCalledWith("reference-image");
  });

  it("自定义参数按类型显示可选配置，非法范围拦截并给出提示", () => {
    const onAddCustom = vi.fn();
    render(
      <ContractInputCatalog
        {...baseProps}
        inputs={["prompt"]}
        onAddCustom={onAddCustom}
        onAddPredefined={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "＋ 新增自定义参数" }));
    fireEvent.click(screen.getByText("可选配置"));
    expect(screen.queryByLabelText("最小值")).toBeNull();
    expect(screen.queryByLabelText("枚举选项")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "数字" }));
    expect(screen.getByLabelText("最小值")).toBeTruthy();
    expect(screen.getByLabelText("最大值")).toBeTruthy();
    expect(screen.queryByLabelText("枚举选项")).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "自定义参数名称" }), {
      target: { value: "数量" },
    });
    fireEvent.change(screen.getByLabelText("最小值"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("最大值"), { target: { value: "5" } });
    expect(screen.getByRole("alert").textContent).toContain("最小值不能大于最大值");
    expect(screen.getByRole("button", { name: "添加" }).hasAttribute("disabled")).toBe(true);
  });

  it("添加成功后类型与临时字段重置；图片类型只留默认值与帮助文案", () => {
    const onAddCustom = vi.fn();
    render(
      <ContractInputCatalog
        {...baseProps}
        inputs={["prompt"]}
        onAddCustom={onAddCustom}
        onAddPredefined={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "＋ 新增自定义参数" }));
    fireEvent.click(screen.getByRole("radio", { name: "图片" }));
    fireEvent.click(screen.getByText("可选配置"));
    expect(screen.getByLabelText("默认值")).toBeTruthy();
    expect(screen.getByLabelText("帮助文案")).toBeTruthy();
    expect(screen.queryByLabelText("最小值")).toBeNull();
    expect(screen.queryByLabelText("最大值")).toBeNull();
    expect(screen.queryByLabelText("枚举选项")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "数字" }));
    fireEvent.change(screen.getByRole("textbox", { name: "自定义参数名称" }), {
      target: { value: "数量" },
    });
    fireEvent.change(screen.getByLabelText("最小值"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("最大值"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(onAddCustom).toHaveBeenCalledWith("数量", "number", { max: 20, min: 10 });

    fireEvent.click(screen.getByRole("radio", { name: "＋ 新增自定义参数" }));
    expect(screen.getByRole("textbox", { name: "自定义参数名称" }).getAttribute("value")).toBe("");
    expect(screen.getByRole("radio", { name: "文本" }).getAttribute("aria-checked")).toBe("true");
  });
});
