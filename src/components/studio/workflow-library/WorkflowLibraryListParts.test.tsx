import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WorkflowListToolbar } from "./WorkflowLibraryListParts";

describe("WorkflowListToolbar", () => {
  it("提供手动刷新入口", async () => {
    const onRefresh = vi.fn();
    render(
      <WorkflowListToolbar
        layout="taskType"
        onRefresh={onRefresh}
        setLayout={vi.fn()}
        setViewMode={vi.fn()}
        view="all"
        viewMode="list"
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "刷新工作流列表" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
