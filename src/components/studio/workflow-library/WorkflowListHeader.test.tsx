import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkflowListHeader } from "./WorkflowListHeader";

const usage = {
  database: { kinds: [{ count: 1, label: "图像编辑" }], total: 1 },
  disk: { kinds: [{ count: 2, label: "文生图" }], total: 2 },
};

afterEach(cleanup);

describe("WorkflowListHeader 表头（#6560）", () => {
  it("两条落点徽标与批量选择同处底部一行容器", () => {
    render(
      <WorkflowListHeader
        empty={false}
        onSearchChange={() => undefined}
        onToggleSelectionMode={() => undefined}
        search=""
        usage={usage}
      />,
    );
    const row = screen.getByTestId("workflow-header-meta-row");
    expect(within(row).getByText("共 2 个")).toBeInTheDocument();
    expect(within(row).getByText("共 1 个")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "批量选择" })).toBeInTheDocument();
  });

  it("点击批量选择触发回调", () => {
    const onToggleSelectionMode = vi.fn();
    render(
      <WorkflowListHeader
        empty={false}
        onSearchChange={() => undefined}
        onToggleSelectionMode={onToggleSelectionMode}
        search=""
        usage={usage}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "批量选择" }));
    expect(onToggleSelectionMode).toHaveBeenCalledTimes(1);
  });

  it("空态（empty）时不显示批量选择，落点徽标仍在", () => {
    render(
      <WorkflowListHeader
        empty
        onSearchChange={() => undefined}
        onToggleSelectionMode={() => undefined}
        search=""
        usage={usage}
      />,
    );
    expect(screen.queryByRole("button", { name: "批量选择" })).toBeNull();
    expect(screen.getByTestId("workflow-header-meta-row")).toBeInTheDocument();
  });
});
