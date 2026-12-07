// 「对比」页签的同名变体切换（#5634）：目标不再让用户手输 id，而是把
// 磁盘 / 官方 / 云端的同名版本横排成可点选的 chip。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { diffWorkflowFiles } from "~/lib/workflow/workflow-file-diff";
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

  it("长文本 widget 的改动按行展示，只列差异行而非整段原文（#5878）", () => {
    const guide = (link: string) =>
      ["# Guide", "", "- Model Links", `- ${link}`, "- end"].join("\n");
    const before = {
      nodes: [{ id: "28", type: "MarkdownNote", inputs: [], widgets_values: [guide("link-a")] }],
    };
    const after = {
      nodes: [{ id: "28", type: "MarkdownNote", inputs: [], widgets_values: [guide("link-B")] }],
    };
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson(before, after)}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );

    expect(screen.getByText("参数 #0")).toBeInTheDocument();
    expect(screen.getByText(/行级差异/)).toBeInTheDocument();
    expect(screen.getAllByText(/省略 \d+ 行相同内容/).length).toBeGreaterThan(0);
    const widgetDiff = screen.getByTestId("workflow-widget-diff-#0");
    expect(widgetDiff).toHaveTextContent(/- - link-a/);
    expect(widgetDiff).toHaveTextContent(/\+ - link-B/);
    /* 未改动的整段标题不再摊开（只作为折叠计数出现）。 */
    expect(screen.queryByText(/# Guide/)).toBeNull();
  });

  it("改动节点显示标题 / 类型 / id，并可展开 git 风格文件 diff（#6227）", async () => {
    const before = {
      nodes: [
        { id: "28", type: "MarkdownNote", title: "提示词", inputs: [], widgets_values: ["a"] },
      ],
    };
    const after = {
      nodes: [
        { id: "28", type: "MarkdownNote", title: "提示词 v2", inputs: [], widgets_values: ["b"] },
      ],
    };
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson(before, after)}
        error={null}
        fileDiff={diffWorkflowFiles(before, after)}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );

    expect(screen.getAllByText(/提示词 v2/).length).toBeGreaterThan(0);
    expect(screen.getByText(/#28/)).toBeInTheDocument();
    expect(screen.getByText(/改动 1 项：参数 #0/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /文件差异（原始 JSON）/ }));
    /* #6246：左右分栏标题 + hunk 归属节点。 */
    expect(screen.getByText(/当前文件 · \d+ 行/)).toBeInTheDocument();
    expect(screen.getByText(/对比文件 · 同名工作流（官方） · \d+ 行/)).toBeInTheDocument();
    expect(screen.getByText(/节点：提示词 v2 #28 · MarkdownNote/)).toBeInTheDocument();
    expect(screen.getByText(/@@ -\d+,\d+ \+\d+,\d+ @@/)).toBeInTheDocument();
  });
});
