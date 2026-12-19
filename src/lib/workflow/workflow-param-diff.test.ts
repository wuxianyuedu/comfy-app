import { describe, expect, it } from "vitest";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import {
  collectCompareModes,
  diffConfigForMode,
  diffParamsForMode,
  diffWiringForMode,
  pickDefaultCompareMode,
  type ParamConfigSide,
} from "~/lib/workflow/workflow-param-diff";

/** 造一个可编辑 widget 输入条目（默认 STRING）。 */
function pin(
  nodeId: string,
  name: string,
  extra: Partial<WorkflowIOMap[string]> = {},
): WorkflowIOMap[string] {
  return {
    direction: "input",
    kind: "widget",
    nodeId,
    name,
    type: "STRING",
    ...extra,
  };
}

function side(
  io: WorkflowIOMap,
  /** 按模式码归拢的落点表；这里补上 `mode:` 前缀，与落库形状一致。 */
  source?: Record<string, Record<string, string | null>>,
  opts: { defaultMode?: string | null; modes?: Array<string> } = {},
): ParamConfigSide {
  const namespaced = source
    ? Object.fromEntries(Object.entries(source).map(([mode, byEntry]) => [`mode:${mode}`, byEntry]))
    : undefined;
  return {
    io,
    paramMap: namespaced ? { source: namespaced } : {},
    modes: opts.modes,
    defaultMode: opts.defaultMode,
  };
}

const T2I = "T2I";

describe("diffWiringForMode — 对外参数落点差异", () => {
  it("同一口两侧连到不同行 → changed；连到同一行 → same", () => {
    const selfIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text"),
      "2::widget::seed": pin("2", "seed", { type: "INT" }),
    };
    const targetIo: WorkflowIOMap = {
      "9::widget::text": pin("9", "text"),
      "2::widget::seed": pin("2", "seed", { type: "INT" }),
    };
    const wiring = diffWiringForMode(
      side(selfIo, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
      side(targetIo, { [T2I]: { prompt: "9::widget::text", seed: "2::widget::seed" } }),
      T2I,
    );
    const prompt = wiring.find((item) => item.entryId === "prompt");
    const seed = wiring.find((item) => item.entryId === "seed");
    expect(prompt?.kind).toBe("changed");
    expect(prompt?.selfIoKey).toBe("1::widget::text");
    expect(prompt?.targetIoKey).toBe("9::widget::text");
    expect(seed?.kind).toBe("same");
  });

  it("self 没连、target 连上 → added；反向 → removed", () => {
    const io: WorkflowIOMap = {
      "1::widget::text": pin("1", "text"),
      "2::widget::seed": pin("2", "seed", { type: "INT" }),
    };
    const wiring = diffWiringForMode(
      side(io, { [T2I]: { seed: "2::widget::seed" } }),
      side(io, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
      T2I,
    );
    expect(wiring.find((item) => item.entryId === "prompt")?.kind).toBe("added");
  });

  const ioBoth: WorkflowIOMap = {
    "1::widget::text": pin("1", "text"),
    "2::widget::seed": pin("2", "seed", { type: "INT" }),
  };
  const wiring2 = diffWiringForMode(
    side(ioBoth, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
    side(ioBoth, { [T2I]: { seed: "2::widget::seed" } }),
    T2I,
  );
  it("self 连上、target 没连 → removed", () => {
    expect(wiring2.find((item) => item.entryId === "prompt")?.kind).toBe("removed");
  });

  it("一侧显式断开、另一侧没连过 → 两侧都算无落点（none，不误报增删）", () => {
    const wiring = diffWiringForMode(
      side(ioBoth, { [T2I]: { negative: null } }),
      side(ioBoth, {}),
      T2I,
    );
    const negative = wiring.find((item) => item.entryId === "negative");
    expect(negative?.self).toBe("disconnected");
    expect(negative?.target).toBe("unwired");
    expect(negative?.kind).toBe("none");
  });
});

describe("diffConfigForMode — 必填 / 可见性 / 模式默认值差异", () => {
  it("必填档位两侧不同 → 计入差异并标出方向", () => {
    const selfIo: WorkflowIOMap = {
      "3::widget::switch": pin("3", "switch", { type: "BOOLEAN", required: true }),
    };
    const targetIo: WorkflowIOMap = {
      "3::widget::switch": pin("3", "switch", { type: "BOOLEAN", required: false }),
    };
    const config = diffConfigForMode(side(selfIo), side(targetIo), T2I);
    const sw = config.find((item) => item.ioKey === "3::widget::switch");
    expect(sw?.required).toEqual({ self: true, target: false, changed: true });
    expect(sw?.visible.changed).toBe(false);
  });

  it("模式默认值不同 → 计入差异（文本化对比）", () => {
    const selfIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { defaultValue: "A" }),
    };
    const targetIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { defaultValue: "B" }),
    };
    const config = diffConfigForMode(side(selfIo), side(targetIo), T2I);
    expect(config[0]?.defaultValue).toEqual({ self: "A", target: "B", changed: true });
  });

  it("可见性按模式覆盖对比（self 可见、target 该模式隐藏）", () => {
    const selfIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text"),
    };
    const targetIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { modeOverrides: { [T2I]: { visible: false } } }),
    };
    const config = diffConfigForMode(side(selfIo), side(targetIo), T2I);
    expect(config[0]?.visible).toEqual({ self: true, target: false, changed: true });
  });

  it("三项都一致的端口不出现在差异里", () => {
    const io: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { defaultValue: "same" }),
    };
    expect(diffConfigForMode(side(io), side(io), T2I)).toHaveLength(0);
  });
});

describe("diffParamsForMode — 汇总计数", () => {
  it("changedWiringCount 只数增删改，changedConfigCount = 配置差异条数", () => {
    const selfIo: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { defaultValue: "A" }),
      "2::widget::seed": pin("2", "seed", { type: "INT" }),
    };
    const targetIo: WorkflowIOMap = {
      "9::widget::text": pin("9", "text", { defaultValue: "B" }),
      "2::widget::seed": pin("2", "seed", { type: "INT" }),
    };
    const result = diffParamsForMode(
      side(selfIo, { [T2I]: { prompt: "1::widget::text", seed: "2::widget::seed" } }),
      side(targetIo, { [T2I]: { prompt: "9::widget::text", seed: "2::widget::seed" } }),
      T2I,
    );
    // prompt changed；size-* / negative / seed 都 same 或 none → 1 处落点差异。
    expect(result.changedWiringCount).toBe(1);
    // 1::widget::text（默认值 A→B）与 9::widget::text（仅 target 出现）都算配置差异。
    expect(result.changedConfigCount).toBeGreaterThan(0);
  });
});

describe("collectCompareModes / pickDefaultCompareMode", () => {
  it("取两侧 modes 并集，self 优先，去重", () => {
    const modes = collectCompareModes(
      side({}, undefined, { modes: ["T2I", "I2I"] }),
      side({}, undefined, { modes: ["I2I", "T2V"] }),
    );
    expect(modes).toEqual(["T2I", "I2I", "T2V"]);
  });

  it("modes 没列、但 modeOverrides 里出现过的模式也补进候选", () => {
    const io: WorkflowIOMap = {
      "1::widget::text": pin("1", "text", { modeOverrides: { I2I: { visible: false } } }),
    };
    const modes = collectCompareModes(side(io, undefined, { modes: [] }), side(io));
    expect(modes).toContain("I2I");
  });

  it("默认停在 self.defaultMode（命中候选时），否则第一个候选", () => {
    expect(
      pickDefaultCompareMode(side({}, undefined, { defaultMode: "I2I" }), ["T2I", "I2I"]),
    ).toBe("I2I");
    expect(
      pickDefaultCompareMode(side({}, undefined, { defaultMode: "ZZZ" }), ["T2I", "I2I"]),
    ).toBe("T2I");
    expect(pickDefaultCompareMode(side({}), [])).toBeNull();
  });
});
