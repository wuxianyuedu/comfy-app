/**
 * 契约变更影响面的行为判据（ISSUE #5747）：使用量与草稿差集都在保存前可见，
 * 数字与左栏导航共用同一份 prop，不在本组件里另算。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { ContractImpactPanel } from "./ContractImpactPanel";

afterEach(cleanup);

const base: ModeContract = { mode: "T2I", inputs: ["prompt", "negative"], required: ["prompt"] };
const usage: ModeUsage = {
  workflows: 3,
  models: 2,
  workflowNames: ["文生图主链", "批量图", "封面图"],
  modelNames: ["flux", "sd"],
};

describe("契约影响面（#5747）", () => {
  it("显示被多少工作流与模型使用，并可展开清单", () => {
    render(<ContractImpactPanel draft={base} stored={[base]} usage={usage} />);
    expect(screen.getByText(/3/)).toBeTruthy();
    expect(screen.getByText(/2/)).toBeTruthy();
    expect(screen.getByText("查看使用方清单")).toBeTruthy();
  });

  it("删除已使用的口立即列出风险，不必保存后运行", () => {
    const draft: ModeContract = { mode: "T2I", inputs: ["prompt"], required: ["prompt"] };
    render(<ContractImpactPanel draft={draft} stored={[base]} usage={usage} />);
    expect(screen.getByText(/删除 negative/)).toBeTruthy();
    expect(screen.getByText(/3 条工作流可能缺落点/)).toBeTruthy();
  });

  it("草稿与基准一致时给出无风险文案", () => {
    render(<ContractImpactPanel draft={base} stored={[base]} usage={undefined} />);
    expect(screen.getByText(/当前草稿相对已生效契约没有结构变更/)).toBeTruthy();
  });

  it("两个使用方同名时各自成行、不报重复 key（#6941 现场：两个 image_minimax_h3_image_t2i）", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <ContractImpactPanel
        draft={base}
        stored={[base]}
        usage={{
          workflows: 2,
          models: 0,
          workflowNames: ["image_minimax_h3_image_t2i", "image_minimax_h3_image_t2i"],
          modelNames: [],
        }}
      />,
    );
    expect(screen.getAllByText("工作流：image_minimax_h3_image_t2i")).toHaveLength(2);
    expect(errSpy.mock.calls.map((c) => c.join(" ")).join(" ")).not.toMatch(/same key/);
    errSpy.mockRestore();
  });
});

describe("影响面失败档与基线口径", () => {
  it("使用量读取失败时不显示 0 使用方与「无影响」，并可重试", () => {
    const retry = vi.fn();
    render(
      <ContractImpactPanel
        draft={base}
        onRetryUsage={retry}
        stored={[base]}
        usage={undefined}
        usageError="network down"
      />,
    );
    expect(screen.getByText(/使用量读取失败/)).toBeTruthy();
    expect(screen.queryByText(/条工作流/)).toBeNull();
    expect(screen.queryByText(/没有结构变更/)).toBeNull();
    screen.getByRole("button", { name: "重试读取影响面使用量" }).click();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("新增模式不伪装成「没有影响」", () => {
    render(<ContractImpactPanel draft={base} stored={[]} usage={undefined} />);
    expect(screen.getByText(/新模式，暂无使用方/)).toBeTruthy();
    expect(screen.queryByText(/0 条工作流/)).toBeNull();
    expect(screen.queryByText(/没有结构变更/)).toBeNull();
  });

  it("对比基准是当前已生效值（stored）：草稿相对已保存覆盖的改动列为风险", () => {
    const effective: ModeContract = {
      mode: "T2I",
      inputs: ["prompt", "negative"],
      required: ["prompt"],
    };
    const draft: ModeContract = { mode: "T2I", inputs: ["prompt"], required: ["prompt"] };
    render(<ContractImpactPanel draft={draft} stored={[effective]} usage={usage} />);
    expect(screen.getByText(/删除 negative/)).toBeTruthy();
  });
});
