// 视频模式已显式给首帧时，额外的参考图仍必须落到工作流的参考图口；没有该口要如实报未生效。
import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { buildEncapsulatedInputs } from "./workflow-encapsulation";

const IO: WorkflowIOMap = {
  firstFrame: {
    direction: "input",
    kind: "widget",
    nodeId: "20",
    name: "image",
    type: "IMAGEUPLOAD",
    defaultValue: "",
  },
};

function valueOf(inputs: Array<{ name: string; value: unknown }>, name: string): unknown {
  return inputs.find((item) => item.name === name)?.value;
}

describe("视频模式 · 首帧与参考图槽", () => {
  it("已给首帧且另带参考图但工作流没有参考图口 → 如实报参考图未生效", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      mode: "I2V",
      paramMap: { source: { "mode:I2V": { "first-frame": "firstFrame" } } },
      values: { firstFrame: "a.png", referenceImages: ["portrait.png"] },
    });
    expect(valueOf(res.workflowInputs, "image")).toBe("a.png");
    expect(res.unmatched).toContain("reference-image");
  });
});
