// 画布逐次运行的 seed 四态兜底（#6526）：节点现选优先，未现选用该模式生效契约的 seedMode，
// 与工坊 / 测试模型同口径；两者都没有则不下发（保持工作流图内自带值）。
import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io.ts";
import { defaultData, type CanvasNodeData } from "~/lib/project-canvas/canvas-types";

import { buildCanvasGeneratePayload } from "./generate-payload";

const seedIo: WorkflowIOMap = {
  "3::seed": { direction: "input", kind: "widget", name: "seed", nodeId: "3", type: "INT" },
};

const node = (seedModes: Record<string, string>): CanvasNodeData => ({
  ...defaultData("workflow"),
  workflowId: "wf-1",
  workflowInputs: {},
  seedModes,
});

const cagOf = (
  inputs: Array<{ name: string; nodeId: string; value?: unknown }> | undefined,
): Array<{ name: string; nodeId: string; value?: unknown }> =>
  (inputs ?? []).filter((i) => i.name === "control_after_generate");

describe("buildCanvasGeneratePayload seed 四态兜底（#6526）", () => {
  it("seed 口连线 + 未现选 + 契约配了四态 → 下发 control_after_generate（random→randomize）", () => {
    const payload = buildCanvasGeneratePayload({
      d: node({}),
      wfIO: seedIo,
      wfMode: "T2I",
      contractSeedMode: "random",
    });
    expect(cagOf(payload.workflowInputs)).toEqual([
      { name: "control_after_generate", nodeId: "3", value: "randomize" },
    ]);
  });

  it("节点现选压过契约默认", () => {
    const payload = buildCanvasGeneratePayload({
      d: node({ "3::seed": "fixed" }),
      wfIO: seedIo,
      wfMode: "T2I",
      contractSeedMode: "random",
    });
    expect(cagOf(payload.workflowInputs)).toEqual([
      { name: "control_after_generate", nodeId: "3", value: "fixed" },
    ]);
  });

  it("无契约默认且未现选 → 不下发（保持工作流自带）", () => {
    const payload = buildCanvasGeneratePayload({ d: node({}), wfIO: seedIo, wfMode: "T2I" });
    expect(cagOf(payload.workflowInputs)).toEqual([]);
  });
});
