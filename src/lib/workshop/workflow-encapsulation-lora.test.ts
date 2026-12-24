// 多角色 LoRA 经契约口下发：多槽逐一落线、单槽按序截断并回 warnings、无槽不静默。
import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import {
  buildEncapsulatedInputs,
  exposedValueOf,
  pruneEmptyExposedValues,
  withExposedValue,
} from "./workflow-encapsulation";

const IO: WorkflowIOMap = {
  loraA: {
    direction: "input",
    kind: "widget",
    nodeId: "10",
    name: "lora_name",
    type: "STRING",
  },
  loraB: {
    direction: "input",
    kind: "widget",
    nodeId: "11",
    name: "lora_name",
    type: "STRING",
  },
  strengthA: {
    direction: "input",
    kind: "widget",
    nodeId: "10",
    name: "strength_model",
    type: "FLOAT",
  },
  strengthB: {
    direction: "input",
    kind: "widget",
    nodeId: "11",
    name: "strength_model",
    type: "FLOAT",
  },
};

function wire(lines: Record<string, string | null>) {
  return { source: { "mode:T2I": lines } };
}

const LORAS = [
  { name: "lora-a", strength: 0.9 },
  { name: "lora-b", strength: 0.6 },
];

describe("buildEncapsulatedInputs · 多角色 LoRA", () => {
  it("两个槽：两个角色 LoRA 各落到自己的 lora_name / strength 端口", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire({
        "lora-name": "loraA",
        "lora-strength": "strengthA",
        "lora-name-2": "loraB",
        "lora-strength-2": "strengthB",
      }),
      mode: "T2I",
      values: { loras: LORAS },
      contractIds: ["lora-name", "lora-strength", "lora-name-2", "lora-strength-2"],
    });
    expect(res.workflowInputs).toEqual([
      { nodeId: "10", name: "lora_name", value: "lora-a" },
      { nodeId: "10", name: "strength_model", value: 0.9 },
      { nodeId: "11", name: "lora_name", value: "lora-b" },
      { nodeId: "11", name: "strength_model", value: 0.6 },
    ]);
    expect(res.unmatched).toEqual([]);
    expect(res.warnings ?? []).toEqual([]);
  });

  it("只提供一个槽：按出场顺序应用第一个，第二个截断并回 warnings", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire({ "lora-name": "loraA", "lora-strength": "strengthA" }),
      mode: "T2I",
      values: { loras: LORAS },
      contractIds: ["lora-name", "lora-strength"],
    });
    expect(res.workflowInputs).toContainEqual({
      nodeId: "10",
      name: "lora_name",
      value: "lora-a",
    });
    expect(res.workflowInputs.some((item) => item.value === "lora-b")).toBe(false);
    expect(res.warnings?.join("")).toContain("只提供 1 个角色 LoRA 槽位");
    expect(res.warnings?.join("")).toContain("lora-b");
  });

  it("工作流没有 LoRA 槽位：不丢输入但必须回 warnings", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire({}),
      mode: "T2I",
      values: { loras: LORAS },
      contractIds: [],
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.warnings?.join("")).toContain("没有可用的角色 LoRA 槽位");
    expect(res.warnings?.join("")).toContain("lora-a");
  });

  it("无角色 LoRA 时行为不变（不下发 lora 口、无 warnings）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      paramMap: wire({ "lora-name": "loraA" }),
      mode: "T2I",
      values: {},
      contractIds: ["lora-name"],
    });
    expect(res.workflowInputs).toEqual([]);
    expect(res.unmatched).toEqual([]);
    expect(res.warnings ?? []).toEqual([]);
  });
});

describe("LoRA 对外值读写", () => {
  const values = {
    loras: [
      { name: "lora-a", strength: 0.9 },
      { name: "lora-b", strength: 0 },
    ],
  };

  it("带序号槽可读（名字 / 强度，0 是有效值）", () => {
    expect(exposedValueOf(values, "lora-name-2")).toBe("lora-b");
    expect(exposedValueOf(values, "lora-strength-2")).toBe("0");
  });

  it("pruneEmpty 剪空名、保留 0 强度", () => {
    expect(
      pruneEmptyExposedValues({
        loras: [
          { name: "  lora-a  ", strength: 0 },
          { name: "  ", strength: 1 },
        ],
      }),
    ).toEqual({ loras: [{ name: "lora-a", strength: 0 }] });
  });

  it("withExposedValue 改第 2 槽名称时保留原强度", () => {
    expect(withExposedValue(values, "lora-name-2", "lora-c")).toMatchObject({
      loras: [
        { name: "lora-a", strength: 0.9 },
        { name: "lora-c", strength: 0 },
      ],
    });
  });
});
