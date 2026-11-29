/** 工作流结构化差异（ISSUE #5339）：噪声字段不进结果，语义变化逐项可见。 */
import { describe, expect, it } from "vitest";

import { diffWorkflowJson } from "./workflow-json-diff";

function graph(nodes: Array<Record<string, unknown>>, links: Array<Array<unknown>> = []) {
  return { nodes, links, last_node_id: 9, last_link_id: 9 };
}

describe("diffWorkflowJson 语义差异", () => {
  it("节点新增 / 删除按 id 聚合，不把数组顺序当变化", () => {
    const a = graph([{ id: "1", type: "A" }]);
    const b = graph([
      { id: "2", type: "B" },
      { id: "1", type: "A" },
    ]);
    const d = diffWorkflowJson(a, b);
    expect(d.added).toEqual([{ id: "2", type: "B", title: undefined }]);
    expect(d.removed).toEqual([]);
    expect(d.changed).toEqual([]);
  });

  it("widget 值按槽位名差异，连线元组差异单独列出", () => {
    const a = graph(
      [
        {
          id: "1",
          type: "A",
          inputs: [{ name: "prompt", widget: { name: "prompt" } }],
          widgets_values: ["旧词"],
        },
      ],
      [[1, "1", 0, "2", 0, "IMAGE"]],
    );
    const b = graph(
      [
        {
          id: "1",
          type: "A",
          inputs: [{ name: "prompt", widget: { name: "prompt" } }],
          widgets_values: ["新词"],
        },
      ],
      [
        [1, "1", 0, "2", 0, "IMAGE"],
        [2, "1", 1, "3", 0, "IMAGE"],
      ],
    );
    const d = diffWorkflowJson(a, b);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]?.widgets).toEqual([{ slot: "prompt", before: "旧词", after: "新词" }]);
    expect(d.linkChanges).toEqual([
      { id: "2", kind: "added", after: [2, "1", 1, "3", 0, "IMAGE"] },
    ]);
  });

  it("pos / flags / last_node_id / UUID 噪声不算变化", () => {
    const a = graph([{ id: "1", type: "A", pos: [0, 0], flags: { collapsed: false }, uuid: "x" }]);
    const b = graph([
      { id: "1", type: "A", pos: [500, 500], flags: { collapsed: true }, uuid: "y" },
    ]);
    b.last_node_id = 99;
    const d = diffWorkflowJson(a, b);
    expect(d.changed).toEqual([]);
  });

  it("脏数据不抛，按空图处理", () => {
    expect(diffWorkflowJson(null, undefined)).toEqual({
      added: [],
      removed: [],
      changed: [],
      linkChanges: [],
    });
    expect(diffWorkflowJson({ nodes: "bad" }, graph([{ id: "1", type: "A" }])).added).toHaveLength(
      1,
    );
  });
});
