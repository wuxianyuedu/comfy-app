// 「对比」页签的对外参数差异视图：消费服务端 metaDiff，按模式渲染三态画布 + 配置差异表 + 模式摘要。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { diffWorkflowMeta, type WorkflowMetaSource } from "~/lib/workflow/workflow-meta-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import { WorkflowParamDiffView } from "./workflow-param-diff-view";

afterEach(cleanup);

const T2I = "T2I";

function pin(
  nodeId: string,
  name: string,
  extra: Partial<WorkflowIOMap[string]> = {},
): WorkflowIOMap[string] {
  return { direction: "input", kind: "widget", nodeId, name, type: "STRING", ...extra };
}

const selfIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", { label: "正向文本", required: true, defaultValue: "A" }),
  "2::widget::seed": pin("2", "seed", { label: "随机种子", type: "INT" }),
};
const targetIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", { label: "正向文本", required: false, defaultValue: "B" }),
  "2::widget::seed": pin("2", "seed", { label: "随机种子", type: "INT" }),
};

const selfSource: WorkflowMetaSource = {
  workflowIO: selfIo,
  paramMap: { source: { [`mode:${T2I}`]: { prompt: "1::widget::text", seed: "2::widget::seed" } } },
  modes: [T2I],
  defaultMode: T2I,
};
const targetSource: WorkflowMetaSource = {
  workflowIO: targetIo,
  paramMap: { source: { [`mode:${T2I}`]: { prompt: "1::widget::text" } } },
  modes: [T2I],
  defaultMode: T2I,
};

const baseProps = {
  compareLabel: "官方 · 同名工作流",
  metaDiff: diffWorkflowMeta(selfSource, targetSource),
  selfDefaultMode: T2I,
  selfIo,
  selfModes: [T2I],
  selfParamMap: selfSource.paramMap,
};

describe("WorkflowParamDiffView", () => {
  it("配置差异表按字段列出两侧值（必填 / 默认值）", () => {
    render(<WorkflowParamDiffView {...baseProps} />);
    expect(screen.getByRole("columnheader", { name: "配置项" })).toBeInTheDocument();
    const row = screen.getByTestId("param-diff-config-1::widget::text-必填");
    expect(row).toHaveTextContent("是");
    expect(row).toHaveTextContent("否");
    expect(screen.getByTestId("param-diff-config-1::widget::text-默认值")).toBeInTheDocument();
  });

  it("metaDiff 为 null 时给出可操作说明，不渲染表格", () => {
    render(<WorkflowParamDiffView {...baseProps} metaDiff={null} />);
    expect(screen.getByText(/没有可比的对外参数元数据/)).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "配置项" })).toBeNull();
  });

  it("画布三态切换：默认混合，切到修改版换说明文案", () => {
    render(<WorkflowParamDiffView {...baseProps} selfId="wf-1" selfName="MiniMax H3 文生图" />);
    expect(screen.getByRole("radio", { name: "混合" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "修改版" }));
    expect(screen.getByText(/仅修改版（对比目标）的对外参数连线/)).toBeInTheDocument();
  });
});
