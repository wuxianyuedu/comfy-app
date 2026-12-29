/**
 * 统一输入表单预览的行为判据（ISSUE #5748）：控件形态复用派生口径，
 * 必填 / 空态 / 远端未承接都在这里定性，不另写一套映射。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { derivedModeContract, type ModeContract } from "~/lib/workshop/model-mode-contract";

import { ContractFormPreview } from "./ContractFormPreview";

afterEach(cleanup);

const withInputs = (draft: ModeContract, extra: Partial<ModeContract>): ModeContract => ({
  ...draft,
  ...extra,
});

describe("契约表单预览", () => {
  it("自定义数字口出现数字控件与作者填的名称", () => {
    const draft = withInputs(derivedModeContract("T2I"), {
      inputs: ["prompt", "custom-number-1"],
      customInputs: [{ id: "custom-number-1", kind: "number", label: "步数" }],
    });
    render(<ContractFormPreview draft={draft} />);
    expect(screen.getByText("步数")).toBeTruthy();
    expect(screen.getByLabelText("步数").getAttribute("type")).toBe("number");
  });

  it("必填标记随 required 变化", () => {
    const base = derivedModeContract("T2I");
    const { rerender } = render(<ContractFormPreview draft={base} />);
    expect(screen.getByText("必填")).toBeTruthy();
    rerender(<ContractFormPreview draft={withInputs(base, { required: [] })} />);
    expect(screen.queryByText("必填")).toBeNull();
  });

  it("删除全部口给空态，不空白面板", () => {
    render(<ContractFormPreview draft={withInputs(derivedModeContract("T2I"), { inputs: [] })} />);
    expect(screen.getByText(/没有可预览的输入口/)).toBeTruthy();
  });

  it("远端视角跳过没有承接的口，并标出仅本地可用", () => {
    const draft = withInputs(derivedModeContract("T2I"), {
      inputs: ["prompt", "reference-image-2"],
    });
    render(<ContractFormPreview draft={draft} />);
    expect(screen.getAllByText("仅本地工作流可用").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "远端模型" }));
    expect(screen.queryByText("仅本地工作流可用")).toBeNull();
  });

  it("数字口按配置显示默认值与范围", () => {
    const draft = withInputs(derivedModeContract("T2I"), {
      inputs: ["custom-number-1"],
      customInputs: [
        {
          config: { defaultValue: "5", help: "1 到 10", max: 10, min: 1 },
          id: "custom-number-1",
          kind: "number",
          label: "步数",
        },
      ],
    });
    render(<ContractFormPreview draft={draft} />);
    const input = screen.getByLabelText("步数");
    expect(input.getAttribute("value")).toBe("5");
    expect(input.getAttribute("min")).toBe("1");
    expect(input.getAttribute("max")).toBe("10");
    expect(screen.getByText(/范围 1–10/)).toBeTruthy();
    expect(screen.getByText("1 到 10")).toBeTruthy();
  });

  it("枚举口渲染成选项而不是自由文本", () => {
    const draft = withInputs(derivedModeContract("T2I"), {
      inputs: ["custom-text-1"],
      customInputs: [
        {
          config: { options: ["写实", "水彩"] },
          id: "custom-text-1",
          kind: "text",
          label: "风格",
        },
      ],
    });
    render(<ContractFormPreview draft={draft} />);
    expect(screen.getByText("写实")).toBeTruthy();
    expect(screen.getByText("水彩")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "风格" })).toBeNull();
  });
});

describe("预览只读与示例标注", () => {
  it("枚举选项明确禁用，输入控件只读", () => {
    const draft = withInputs(derivedModeContract("T2I"), {
      inputs: ["prompt", "custom-text-1"],
      customInputs: [
        { config: { options: ["写实", "水彩"] }, id: "custom-text-1", kind: "text", label: "风格" },
      ],
    });
    render(<ContractFormPreview draft={draft} />);
    expect(screen.getByRole("button", { name: "写实" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "水彩" })).toBeDisabled();
    const prompt = screen.getByLabelText("提示词");
    expect(prompt.hasAttribute("readonly")).toBe(true);
  });

  it("尺寸示例标注示例值，并展示输入口顺序说明", () => {
    render(<ContractFormPreview draft={derivedModeContract("T2I")} />);
    expect(screen.getByText((text) => text.includes("示例值：16:9 / 1k"))).toBeTruthy();
    expect(screen.getByText("第 1 项")).toBeTruthy();
    expect(screen.getByText(/预览按契约的输入口顺序排列/)).toBeTruthy();
  });
});
