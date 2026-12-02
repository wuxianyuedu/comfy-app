/**
 * `resolveEffectiveWorkflowIO` 的判据（#5666）：App Mode 优先、应用内兜底。
 * 纯函数，不依赖数据库 / ComfyUI。
 */
import { describe, expect, it } from "vitest";

import { resolveEffectiveWorkflowIO } from "./workflow-io-effective";
import type { WorkflowIOMap } from "./workflow-io-types";

/** 最小 RAW：节点 1 有一个 widget 输入 + 一个连线输入 + 一个输出。 */
const RAW = {
  nodes: [
    {
      id: 1,
      type: "KSampler",
      inputs: [
        { name: "seed", widget: { name: "seed" } },
        { name: "model", link: 2 },
      ],
      outputs: [{ name: "LATENT" }],
    },
  ],
  extra: {
    linearData: {
      inputs: [
        ["root:1:seed", "seed"],
        ["root:1:model", "model"],
      ],
      outputs: ["1"],
    },
  },
};

describe("resolveEffectiveWorkflowIO", () => {
  it("没有 App Mode 选择时回落应用内 workflowIO", () => {
    const stored: WorkflowIOMap = {
      "1::widget::seed": { direction: "input", kind: "widget", nodeId: "1", name: "seed" },
    };
    expect(
      resolveEffectiveWorkflowIO({
        rawJson: { nodes: [{ id: 1, type: "KSampler" }] },
        workflowIO: stored,
      }),
    ).toEqual({ io: stored, source: "inApp" });
  });

  it("有 App Mode 选择时按节点图映射，并合并同名条目的作者元数据", () => {
    const stored: WorkflowIOMap = {
      "1::widget::seed": {
        direction: "input",
        kind: "widget",
        nodeId: "1",
        name: "seed",
        label: "随机种子",
        required: true,
        modeOverrides: { T2I: { defaultValue: 7, visible: false } },
      },
      /* App Mode 没选中的旧引脚不应出现在生效面里。 */
      "9::widget::steps": { direction: "input", kind: "widget", nodeId: "9", name: "steps" },
    };
    const { io, source } = resolveEffectiveWorkflowIO({ rawJson: RAW, workflowIO: stored });
    expect(source).toBe("appMode");
    expect(Object.keys(io).sort()).toEqual([
      "1::output::LATENT",
      "1::param::model",
      "1::widget::seed",
    ]);
    expect(io["1::widget::seed"]).toMatchObject({
      label: "随机种子",
      required: true,
      /* App Mode 决定暴露面 ⇒ 历史 visible=false 不能把选中的引脚藏起来；
       * 模式默认值仍保留。 */
      modeOverrides: { T2I: { defaultValue: 7 } },
    });
    expect(io["1::param::model"]?.kind).toBe("param");
    expect(io["1::output::LATENT"]?.direction).toBe("output");
  });

  it("linearData 为空（inputs/outputs 都是空数组）按没有配置处理", () => {
    const stored: WorkflowIOMap = {
      "1::widget::seed": { direction: "input", kind: "widget", nodeId: "1", name: "seed" },
    };
    expect(
      resolveEffectiveWorkflowIO({
        rawJson: { nodes: [], extra: { linearData: { inputs: [], outputs: [] } } },
        workflowIO: stored,
      }),
    ).toEqual({ io: stored, source: "inApp" });
  });
});
