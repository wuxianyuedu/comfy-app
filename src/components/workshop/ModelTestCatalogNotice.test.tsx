import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestCatalogNotice } from "./ModelTestCatalogNotice";
import type { ModelTestCatalogErrors } from "./model-test-config";

afterEach(cleanup);

const CONFIG_ERROR = "模型配置读取失败：网络连接失败，请检查网络后重试";
const WORKFLOW_ERROR = "本地工作流清单未加载：请求超时";

const errors: ModelTestCatalogErrors = {
  adapters: null,
  config: CONFIG_ERROR,
  contracts: null,
  workflows: WORKFLOW_ERROR,
};

describe("ModelTestCatalogNotice（#5709）", () => {
  it("逐条列出失败来源，并提供重试出口", () => {
    const onRetry = vi.fn();
    render(<ModelTestCatalogNotice errors={errors} onRetry={onRetry} />);

    expect(screen.getByText("部分数据没加载出来")).toBeTruthy();
    expect(screen.getByText(CONFIG_ERROR)).toBeTruthy();
    expect(screen.getByText(WORKFLOW_ERROR)).toBeTruthy();
    /* 只列失败的那两份，成功来源不占位。 */
    expect(screen.queryByText(/模式契约/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("三份都成功时不渲染任何东西", () => {
    const { container } = render(
      <ModelTestCatalogNotice
        errors={{ adapters: null, config: null, contracts: null, workflows: null }}
        onRetry={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("重试在途：按钮禁用并显示「重试中…」", () => {
    render(<ModelTestCatalogNotice errors={errors} onRetry={vi.fn()} retrying />);
    const button = screen.getByRole("button", { name: "重试中…" });
    expect(button).toHaveProperty("disabled", true);
  });

  it("danger 档说的是「没有加载出来」，不是「还没有模型」", () => {
    render(<ModelTestCatalogNotice errors={errors} onRetry={vi.fn()} tone="danger" />);
    expect(screen.getByText("候选模型没有加载出来")).toBeTruthy();
    /* danger 档不给「已加载的候选仍可使用」那句（本来就没有候选）。 */
    expect(screen.queryByText(/已加载的候选仍可使用/)).toBeNull();
  });

  it("compact 档在窄栏竖排：清单 + 全宽重试按钮都还在", () => {
    const onRetry = vi.fn();
    render(<ModelTestCatalogNotice compact errors={errors} onRetry={onRetry} tone="danger" />);

    expect(screen.getByText("候选模型没有加载出来")).toBeTruthy();
    expect(screen.getByText(CONFIG_ERROR)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
