import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WorkflowListEmptyState } from "./WorkflowListEmptyState";

describe("WorkflowListEmptyState", () => {
  it("筛选无结果时显示清除筛选，不显示导入引导", () => {
    const onClear = vi.fn();
    render(
      <WorkflowListEmptyState
        hasActiveFilters
        localRootsHint={null}
        onClearFilters={onClear}
        onImport={vi.fn()}
        onSearchChange={vi.fn()}
        search=""
      />,
    );
    expect(screen.getByText("没有符合筛选条件的工作流")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清除全部筛选" }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("还没有工作流")).toBeNull();
    expect(screen.queryByRole("button", { name: "导入工作流" })).toBeNull();
  });
});
