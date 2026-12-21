import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import {
  buildNativeWorkflowInputs,
  missingNativeRequiredLabels,
  seedModesForNativeIO,
} from "./model-test-native";

const IO: WorkflowIOMap = {
  "3::widget::prompt": {
    defaultValue: "默认提示词",
    direction: "input",
    kind: "widget",
    label: "提示词",
    name: "prompt",
    nodeId: "3",
    type: "STRING",
  },
  "3::widget::steps": {
    defaultValue: 20,
    direction: "input",
    kind: "widget",
    label: "步数",
    name: "steps",
    nodeId: "3",
    required: true,
    type: "INT",
  },
  "3::widget::seed": {
    defaultValue: 42,
    direction: "input",
    kind: "widget",
    label: "种子",
    name: "seed",
    nodeId: "3",
    seedMode: "fixed",
    type: "INT",
  },
};

describe("model-test-native 原生 IO 纯逻辑", () => {
  it("按模式解析 seed 四态初值（模式覆盖优先）", () => {
    const io: WorkflowIOMap = {
      ...IO,
      "3::widget::seed": {
        ...IO["3::widget::seed"]!,
        modeOverrides: { T2I: { seedMode: "decrement" } },
      },
    };
    expect(seedModesForNativeIO(io, "T2I")).toEqual({ "3::widget::seed": "decrement" });
  });

  it("缺必填原生参数时给出展示名", () => {
    expect(missingNativeRequiredLabels(IO, { "3::widget::steps": undefined }, "T2I")).toEqual([
      "步数",
    ]);
    expect(missingNativeRequiredLabels(IO, { "3::widget::steps": 30 }, "T2I")).toEqual([]);
  });

  it("组装 workflowInputs：跳过空值、保留数值并追加 seed 四态覆盖", () => {
    const inputs = buildNativeWorkflowInputs(
      IO,
      {
        "3::widget::prompt": "",
        "3::widget::seed": 42,
        "3::widget::steps": 30,
      },
      { "3::widget::seed": "random" },
    );
    expect(inputs).toEqual(
      expect.arrayContaining([
        { name: "steps", nodeId: "3", value: 30 },
        { name: "seed", nodeId: "3", value: 42 },
        { name: "control_after_generate", nodeId: "3", value: "randomize" },
      ]),
    );
    expect(inputs).toHaveLength(3);
  });
});
