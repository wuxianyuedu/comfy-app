// 「对比」页签的同名变体切换（#5634）：目标不再让用户手输 id，而是把
// 磁盘 / 官方 / 云端的同名版本横排成可点选的 chip。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { diffWorkflowJson } from "~/lib/workflow/workflow-json-diff";

import { WorkflowDiffTab } from "./WorkflowDiffTab";

afterEach(cleanup);

describe("WorkflowDiffTab 同名变体", () => {
  it("列出同名版本并切换目标", () => {
    const onTargetChange = vi.fn();
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }, { id: "2" }] })}
        error={null}
        loading={false}
        onTargetChange={onTargetChange}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[
          { id: "wf-official", name: "同名工作流", source: "official" },
          { id: "wf-cloud", name: "同名工作流", source: "cloud" },
        ]}
      />,
    );

    expect(screen.getByText("当前对比：同名工作流（官方）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "云端 · 同名工作流" }));
    expect(onTargetChange).toHaveBeenCalledWith("wf-cloud");
  });

  it("没有同名其他版本时如实说明，不显示目标 chip", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={null}
        variants={[]}
      />,
    );

    expect(screen.getByText(/没有其他同名版本可对比/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
