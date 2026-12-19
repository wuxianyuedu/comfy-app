// 「对比」页签的对外参数差异视图：按模式列出连线落点 / 必填 / 可见 / 模式默认值的两侧差异。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ParamConfigSide } from "~/lib/workflow/workflow-param-diff";

import { WorkflowParamDiffView } from "./workflow-param-diff-view";

afterEach(cleanup);

const T2I = "T2I";

function side(
  io: WorkflowIOMap,
  source?: Record<string, Record<string, string | null>>,
): ParamConfigSide {
  const namespaced = source
    ? Object.fromEntries(Object.entries(source).map(([mode, byEntry]) => [`mode:${mode}`, byEntry]))
    : {};
  return { io, paramMap: { source: namespaced }, modes: [T2I], defaultMode: T2I };
}

function pin(
  nodeId: string,
  name: string,
  extra: Partial<WorkflowIOMap[string]> = {},
): WorkflowIOMap[string] {
  return { direction: "input", kind: "widget", nodeId, name, type: "STRING", ...extra };
}

const selfIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", { required: true, defaultValue: "A" }),
  "2::widget::seed": pin("2", "seed", { type: "INT" }),
};
const targetIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", { required: false, defaultValue: "B" }),
  "2::widget::seed": pin("2", "seed", { type: "INT" }),
};

describe("WorkflowParamDiffView", () => {
  it("按模式标出连线落点的删除与一致，并汇总差异数", () => {
    render(
      <WorkflowParamDiffView
        compareLabel="官方"
        paramConfig={{
          self: side(selfIo, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
          target: side(targetIo, { [T2I]: { prompt: "1::widget::text" } }),
        }}
      />,
    );

    // seed：self 连、target 没连 → 目标删除。
    const seedRow = screen.getByTestId("param-diff-wiring-seed");
    expect(seedRow).toHaveTextContent("目标删除");
    // prompt：两侧都连到同一行 → 一致。
    expect(screen.getByTestId("param-diff-wiring-prompt")).toHaveTextContent("一致");
    // 汇总：连线差异 1（seed），配置差异 1（1::widget::text 必填 + 默认值）。
    expect(screen.getByText(/连线差异 1 · 配置差异 1/)).toBeInTheDocument();
  });

  it("必填与模式默认值的两侧差异单独成行", () => {
    render(
      <WorkflowParamDiffView
        compareLabel="官方"
        paramConfig={{
          self: side(selfIo, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
          target: side(targetIo, { [T2I]: { prompt: "1::widget::text" } }),
        }}
      />,
    );
    // 表头三列 + 该行按列给出「原版 → 修改版」的值。
    expect(screen.getByRole("columnheader", { name: "必填" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "模式默认值" })).toBeInTheDocument();
    const configRow = screen.getByTestId("param-diff-config-1::widget::text");
    expect(configRow).toHaveTextContent("是");
    expect(configRow).toHaveTextContent("否");
    expect(configRow).toHaveTextContent("A");
    expect(configRow).toHaveTextContent("B");
  });

  it("对比目标没有对外参数配置时给出说明，不渲染差异行", () => {
    render(
      <WorkflowParamDiffView
        compareLabel="磁盘当前内容"
        paramConfig={{ self: side(selfIo), target: null }}
      />,
    );
    expect(screen.getByText(/没有可比对的对外参数配置/)).toBeInTheDocument();
    expect(screen.queryByTestId("param-diff-wiring-seed")).toBeNull();
  });

  it("两侧都没有模式时提示先配置模式", () => {
    const noMode: ParamConfigSide = { io: {}, paramMap: {}, modes: [], defaultMode: null };
    render(
      <WorkflowParamDiffView compareLabel="官方" paramConfig={{ self: noMode, target: noMode }} />,
    );
    expect(screen.getByText(/还没有配置模式/)).toBeInTheDocument();
  });

  it("画布三态切换：默认混合，切到修改版换说明文案", () => {
    render(
      <WorkflowParamDiffView
        compareLabel="官方 · 同名工作流"
        paramConfig={{
          self: side(selfIo, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
          target: side(targetIo, { [T2I]: { prompt: "1::widget::text" } }),
        }}
        selfId="wf-1"
        selfName="MiniMax H3 文生图"
      />,
    );
    // 三枚 chip 都在，默认选中「混合」。
    expect(screen.getByRole("radio", { name: "原版" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "修改版" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "混合" })).toBeChecked();
    // 切到「修改版」→ 说明文案换成单侧目标。
    fireEvent.click(screen.getByRole("radio", { name: "修改版" }));
    expect(screen.getByRole("radio", { name: "修改版" })).toBeChecked();
    expect(screen.getByText(/仅修改版（对比目标）的对外参数连线/)).toBeInTheDocument();
  });
});
