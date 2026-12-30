/**
 * AssetRegenerateSection — 资产详情「按参数重新生成」区的视图契约（FR-AL-04）：
 * 逐字段「快照值 → 将要使用的值」、缺失 / 接不上状态、同参数与换种子两份载荷。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { AssetRegeneratePlan } from "~/lib/workshop/asset-regenerate";

import { AssetRegenerateSection } from "./AssetRegenerateSection";

afterEach(cleanup);

const BASE_PLAN: AssetRegeneratePlan = {
  assetId: "asset-1",
  canRegenerate: true,
  fields: [
    {
      id: "workflow",
      label: "工作流",
      nextValue: "flux-dev",
      snapshotValue: "flux-dev",
      status: "same",
    },
    {
      id: "prompt",
      label: "正向提示词",
      nextValue: "霓虹雨夜",
      snapshotValue: "霓虹雨夜",
      status: "same",
    },
    {
      id: "seed",
      label: "种子",
      nextValue: "接不上（沿用工作流默认值）",
      message: "以下设置本次未生效（工作流没有连到对应端口的线，已沿用工作流内默认值）：种子。",
      snapshotValue: "42",
      status: "unmatched",
    },
  ],
  kind: "image",
  mode: "T2I",
  newSeed: 43,
  newSeedPrefill: {
    inputs: { prompt: "霓虹雨夜", seed: "43" },
    mode: "T2I",
    sourceAssetId: "asset-1",
    sourceAssetName: "雨夜.png",
    warnings: [],
  },
  prefill: {
    inputs: { prompt: "霓虹雨夜", seed: "42" },
    mode: "T2I",
    sourceAssetId: "asset-1",
    sourceAssetName: "雨夜.png",
    warnings: [],
  },
  unmatched: ["seed"],
  unmatchedMessage:
    "以下设置本次未生效（工作流没有连到对应端口的线，已沿用工作流内默认值）：种子。",
  warnings: [],
  workflowFound: true,
  workflowId: "wf-1",
  workflowMessage: null,
  workflowName: "flux-dev",
};

describe("AssetRegenerateSection — 按参数重新生成", () => {
  it("逐字段展示快照值 → 将要使用的值，并标出接不上的字段与读数", () => {
    render(<AssetRegenerateSection onRegenerate={vi.fn()} plan={BASE_PLAN} />);
    expect(screen.getByText("按参数重新生成")).toBeTruthy();
    const fields = screen.getByTestId("asset-regenerate-fields");
    expect(fields.textContent).toContain("flux-dev");
    expect(fields.textContent).toContain("霓虹雨夜");
    expect(fields.textContent).toContain("42");
    expect(fields.textContent).toContain("接不上（沿用工作流默认值）");
    expect(screen.getAllByText("一致").length).toBe(2);
    expect(screen.getByText("接不上")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("种子");
  });

  it("「用此参数生成」送同参数载荷，「换种子再出一张」送新种子载荷", () => {
    const onRegenerate = vi.fn();
    render(<AssetRegenerateSection onRegenerate={onRegenerate} plan={BASE_PLAN} />);
    fireEvent.click(screen.getByRole("button", { name: "用此参数生成" }));
    expect(onRegenerate).toHaveBeenLastCalledWith(BASE_PLAN.prefill);
    expect(screen.getByText("新种子：43")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "换种子再出一张" }));
    expect(onRegenerate).toHaveBeenLastCalledWith(BASE_PLAN.newSeedPrefill);
  });

  it("工作流缺失 / 参考图需重选就地说明；未传回调时按钮禁用", () => {
    const plan: AssetRegeneratePlan = {
      ...BASE_PLAN,
      fields: [
        {
          id: "workflow",
          label: "工作流",
          message: "工作流已不存在或不可用（wf-1）；参数已带入测试模型，请重选模型后再生成",
          nextValue: "工作流已不存在",
          snapshotValue: "flux-dev",
          status: "missing",
        },
        {
          id: "reference-image",
          label: "参考图",
          message: "参考图不会随参数快照静默带入测试模型，请重新选择后再生成。",
          nextValue: "需在测试模型重新选择",
          snapshotValue: "1 张",
          status: "changed",
        },
      ],
      newSeed: null,
      newSeedPrefill: null,
      unmatchedMessage: null,
      workflowFound: false,
      workflowMessage: "工作流已不存在或不可用（wf-1）；参数已带入测试模型，请重选模型后再生成",
    };
    render(<AssetRegenerateSection plan={plan} />);
    expect(screen.getByText("工作流缺失")).toBeTruthy();
    expect(screen.getByText("需重选")).toBeTruthy();
    expect(screen.getByText(/工作流已不存在或不可用/)).toBeTruthy();
    expect(screen.getByText(/参考图不会随参数快照静默带入/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "用此参数生成" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "换种子再出一张" })).toBeDisabled();
  });

  it("读取中给骨架、失败给行内 alert 与重试；不可重生成给原因说明而非整区消失", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<AssetRegenerateSection loading />);
    expect(screen.getByRole("status")).toBeTruthy();
    rerender(<AssetRegenerateSection error="网络不可用" onRetry={onRetry} />);
    expect(screen.getByRole("alert").textContent).toContain("网络不可用");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <AssetRegenerateSection
        plan={{
          ...BASE_PLAN,
          canRegenerate: false,
          unmatchedMessage: "以下设置本次未生效：种子。",
          workflowMessage: "工作流缺少必要参数",
        }}
      />,
    );
    expect(screen.queryByText("按参数重新生成")).toBeNull();
    expect(screen.getByText("无法按参数直接重新生成")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("以下设置本次未生效");
    expect(screen.getByText("工作流缺少必要参数")).toBeTruthy();

    /* 没有任何原因时给兜底说明与替代出口。 */
    rerender(
      <AssetRegenerateSection
        plan={{
          ...BASE_PLAN,
          canRegenerate: false,
          unmatchedMessage: null,
          workflowMessage: null,
        }}
      />,
    );
    expect(screen.getByRole("note").textContent).toContain("无法直接 1:1 复现");
  });
});
