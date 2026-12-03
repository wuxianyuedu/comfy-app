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

describe("契约表单预览（#5748）", () => {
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
});
