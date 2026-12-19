import { describe, expect, it } from "vitest";

import { diffWorkflowMeta, hasMetaDiff, type WorkflowMetaSource } from "./workflow-meta-diff";

/** 一行的元数据列（仓储原始形状：modes 是 JSON 文本，其余是 json 模式列）。 */
function row(over: Partial<WorkflowMetaSource> = {}): WorkflowMetaSource {
  return { defaultMode: null, modes: "[]", paramMap: null, workflowIO: null, ...over };
}

describe("连线（paramMap）", () => {
  it("同一条线换了落点 → changed，前后值都在", () => {
    const diff = diffWorkflowMeta(
      row({ paramMap: { source: { "mode:T2I": { prompt: "6.text" } } } }),
      row({ paramMap: { source: { "mode:T2I": { prompt: "7.text" } } } }),
    );
    expect(diff.wiring).toEqual([
      {
        after: "7.text",
        before: "6.text",
        kind: "changed",
        mode: "T2I",
        namespace: "source",
        slot: "prompt",
      },
    ]);
    expect(hasMetaDiff(diff)).toBe(true);
  });

  it("作者显式断开（null）与「没这条线」是两种读数", () => {
    const disconnected = diffWorkflowMeta(
      row({ paramMap: { source: { "mode:T2I": { prompt: "6.text" } } } }),
      row({ paramMap: { source: { "mode:T2I": { prompt: null } } } }),
    );
    expect(disconnected.wiring[0]).toMatchObject({ after: null, kind: "changed" });
    const absent = diffWorkflowMeta(
      row({ paramMap: { source: { "mode:T2I": { prompt: "6.text" } } } }),
      row({ paramMap: { source: { "mode:T2I": {} } } }),
    );
    expect(absent.wiring[0]).toMatchObject({ after: undefined, kind: "removed" });
    /* 反方向：前侧是「断开」而不是「没画」，接到线上时读作 changed（前值 null）。 */
    const reconnected = diffWorkflowMeta(
      row({ paramMap: { source: { "mode:T2I": { prompt: null } } } }),
      row({ paramMap: { source: { "mode:T2I": { prompt: "6.text" } } } }),
    );
    expect(reconnected.wiring[0]).toMatchObject({ before: null, kind: "changed" });
  });

  it("新模式整表 added；旧模式换了槽位 = 一条 added + 一条 removed", () => {
    const diff = diffWorkflowMeta(
      row({ paramMap: { source: { "mode:T2I": { prompt: "6.text" } } } }),
      row({
        paramMap: {
          source: { "mode:I2I": { prompt: "9.text" }, "mode:T2I": { negative: "8.text" } },
        },
      }),
    );
    expect(diff.wiring.map((w) => `${w.namespace}/${w.mode}/${w.slot}/${w.kind}`)).toEqual([
      "source/I2I/prompt/added",
      "source/T2I/negative/added",
      "source/T2I/prompt/removed",
    ]);
  });

  it("output / referenceLoaders / sizeSource 三个键空间同样参与，绑定对象深比较", () => {
    const diff = diffWorkflowMeta(
      row({
        paramMap: {
          output: { "mode:T2I": { image: "12.images" } },
          referenceLoaders: { "mode:I2I": { ref1: { presetId: "p-a" } } },
          sizeSource: { "mode:I2I": { from: "reference-image" } },
        },
      }),
      row({
        paramMap: {
          output: { "mode:T2I": { image: "13.images" } },
          referenceLoaders: { "mode:I2I": { ref1: { presetId: "p-b" } } },
          sizeSource: { "mode:I2I": { from: "reference-image" } },
        },
      }),
    );
    expect(diff.wiring.map((w) => `${w.namespace}/${w.kind}`)).toEqual([
      "output/changed",
      "referenceLoaders/changed",
    ]);
  });

  it("列脏（顶层不是对象）→ 按「没有内容」处理，不抛", () => {
    const diff = diffWorkflowMeta(row({ paramMap: "坏了" }), row({ paramMap: null }));
    expect(diff.wiring).toEqual([]);
  });
});

describe("模式（modes / defaultMode）", () => {
  it("增删与默认模式变更分别可读", () => {
    const diff = diffWorkflowMeta(
      row({ defaultMode: "T2I", modes: '["T2I","I2I"]' }),
      row({ defaultMode: "I2I", modes: '["I2I","V2V"]' }),
    );
    expect(diff.modes).toEqual({
      added: ["V2V"],
      defaultAfter: "I2I",
      defaultBefore: "T2I",
      removed: ["T2I"],
      reordered: false,
    });
  });

  it("集合相同、顺序不同 → 只报 reordered", () => {
    const diff = diffWorkflowMeta(row({ modes: '["T2I","I2I"]' }), row({ modes: '["I2I","T2I"]' }));
    expect(diff.modes).toMatchObject({ added: [], removed: [], reordered: true });
    expect(hasMetaDiff(diff)).toBe(true);
  });

  it("modes 列是坏 JSON → 空清单，不抛", () => {
    const diff = diffWorkflowMeta(row({ modes: "{不是数组" }), row({ modes: "[]" }));
    expect(diff.modes).toMatchObject({ added: [], removed: [], reordered: false });
    expect(hasMetaDiff(diff)).toBe(false);
  });
});

describe("参数配置（workflowIO 整行）", () => {
  const entry = {
    classType: "KSampler",
    defaultValue: 42,
    direction: "input",
    kind: "widget",
    label: "步数",
    modeOverrides: { I2I: { required: true, visible: false } },
    name: "steps",
    nodeId: "3",
    nodeTitle: "采样器",
    required: false,
  };

  it("逐字段整行对比：默认值与必填都出，派生显示面（classType / nodeTitle / options）不比", () => {
    const diff = diffWorkflowMeta(
      row({ workflowIO: { steps: entry } }),
      row({
        workflowIO: {
          steps: {
            ...entry,
            classType: "KSamplerAdvanced",
            defaultValue: 30,
            nodeTitle: "采样器（改过的标题）",
            options: ["a", "b"],
          },
        },
      }),
    );
    expect(diff.io).toHaveLength(1);
    expect(diff.io[0]).toMatchObject({ ioKey: "steps", kind: "changed", title: "步数" });
    expect(diff.io[0]?.fields).toEqual([{ after: 30, before: 42, field: "defaultValue" }]);
  });

  it("模式覆盖扁平成 modeOverrides.<模式>.<字段>", () => {
    const diff = diffWorkflowMeta(
      row({ workflowIO: { steps: entry } }),
      row({ workflowIO: { steps: { ...entry, modeOverrides: { I2I: { required: false } } } } }),
    );
    expect(diff.io[0]?.fields).toEqual([
      { after: false, before: true, field: "modeOverrides.I2I.required" },
      { after: undefined, before: false, field: "modeOverrides.I2I.visible" },
    ]);
  });

  it("新增 / 删除条目：字段清单就是那一侧的全部配置", () => {
    const added = diffWorkflowMeta(row({ workflowIO: {} }), row({ workflowIO: { steps: entry } }));
    expect(added.io[0]).toMatchObject({ kind: "added", title: "步数" });
    expect(added.io[0]?.fields.map((f) => f.field)).toEqual([
      "defaultValue",
      "direction",
      "kind",
      "label",
      "modeOverrides.I2I.required",
      "modeOverrides.I2I.visible",
      "name",
      "nodeId",
      "required",
    ]);
    const removed = diffWorkflowMeta(
      row({ workflowIO: { steps: entry } }),
      row({ workflowIO: {} }),
    );
    expect(removed.io[0]?.kind).toBe("removed");
  });

  it("没有作者名时回退端口名，再回退 ioKey", () => {
    const byName = diffWorkflowMeta(
      row({ workflowIO: { k: { direction: "input", kind: "widget", name: "cfg", nodeId: "4" } } }),
      row({ workflowIO: {} }),
    );
    expect(byName.io[0]?.title).toBe("cfg");
  });

  it("两份完全一致 → 三个维度都空，hasMetaDiff 为 false", () => {
    const source = row({
      defaultMode: "T2I",
      modes: '["T2I"]',
      paramMap: { source: { "mode:T2I": { prompt: "6.text" } } },
      workflowIO: { steps: entry },
    });
    const diff = diffWorkflowMeta(source, structuredClone(source));
    expect(diff.io).toEqual([]);
    expect(diff.wiring).toEqual([]);
    expect(diff.modes).toMatchObject({ added: [], removed: [], reordered: false });
    expect(hasMetaDiff(diff)).toBe(false);
  });

  it("workflowIO 列顶层不是对象 → 按空表参与；条目缺身份字段由读边界丢弃", () => {
    const diff = diffWorkflowMeta(
      row({ workflowIO: 42 }),
      row({
        workflowIO: { a: { direction: "input", kind: "widget", name: "n", nodeId: "1" }, b: {} },
      }),
    );
    expect(diff.io.map((e) => `${e.ioKey}/${e.kind}`)).toEqual(["a/added"]);
    expect(diff.io[0]?.title).toBe("n");
  });
});
