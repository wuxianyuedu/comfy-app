import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WorkflowListToolbar } from "./WorkflowLibraryListParts";

describe("WorkflowListToolbar", () => {
  it("提供手动刷新入口", async () => {
    const onRefresh = vi.fn();
    render(
      <WorkflowListToolbar
        layout="source"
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

  it("刷新在飞：图标换成持续转圈的加载件，并禁用防重复点", () => {
    render(
      <WorkflowListToolbar
        layout="source"
        onRefresh={vi.fn()}
        refreshing
        setLayout={vi.fn()}
        setViewMode={vi.fn()}
        view="all"
        viewMode="list"
      />,
    );

    const button = screen.getByRole("button", { name: "刷新工作流列表" });
    expect(button).toBeDisabled();
    /* 转圈走加载件基元（不自写 animate-spin）；↻ 本体在刷新期间不再渲染。 */
    expect(button.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(button.querySelector(".lucide-refresh-cw")).toBeNull();
  });
});
