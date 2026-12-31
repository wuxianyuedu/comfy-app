/**
 * 载荷组装侧的尺寸来源声明：工作流级 `paramMap.sizeSource.mode:<模式>` 声明后，
 * 外部尺寸值不下发、也不报 `unmatched: size`。
 */
import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { buildEncapsulatedInputs } from "./workflow-encapsulation";

const IO: WorkflowIOMap = {
  positive_prompt: {
    direction: "input",
    kind: "widget",
    multiline: true,
    name: "positive_prompt",
    nodeId: "6",
    type: "STRING",
  },
  width: {
    defaultValue: 1024,
    direction: "input",
    kind: "widget",
    name: "width",
    nodeId: "5",
    type: "INT",
  },
  height: {
    defaultValue: 1024,
    direction: "input",
    kind: "widget",
    name: "height",
    nodeId: "5",
    type: "INT",
  },
};

/** 尺寸表达（与 `~/lib/media/size-presets` 的 `SizeSpec` 同形）。 */
const SIZE = { clarity: "1k", multiple: 64, ratio: "3:4" };

function wire(mode: string, targets: Record<string, string>): Record<string, unknown> {
  return { source: { [`mode:${mode}`]: targets } };
}

describe("工作流级 sizeSource → 封装载荷", () => {
  it("声明 sizeSource 后，外部尺寸值不下发也不报 unmatched", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      mode: "FLF2VA",
      paramMap: {
        ...wire("FLF2VA", { "size-width": "width", "size-height": "height" }),
        sizeSource: { "mode:FLF2VA": { from: "first-frame" } },
      },
      values: { size: SIZE },
    });
    const names = res.workflowInputs.map((item) => item.name);
    expect(names).not.toContain("width");
    expect(names).not.toContain("height");
    expect(res.unmatched).toEqual([]);
  });

  it("没声明 sizeSource 时照旧下发（尺寸由外部传入）", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      mode: "T2I",
      paramMap: wire("T2I", { "size-width": "width", "size-height": "height" }),
      values: { size: SIZE },
    });
    const names = res.workflowInputs.map((item) => item.name);
    expect(names).toContain("width");
    expect(names).toContain("height");
  });

  it("别的模式的声明不串味", () => {
    const res = buildEncapsulatedInputs({
      io: IO,
      mode: "FLF2VA",
      paramMap: {
        ...wire("FLF2VA", { "size-width": "width", "size-height": "height" }),
        sizeSource: { "mode:I2I": { from: "reference-image" } },
      },
      values: { size: SIZE },
    });
    expect(res.workflowInputs.map((item) => item.name)).toContain("width");
  });
});
