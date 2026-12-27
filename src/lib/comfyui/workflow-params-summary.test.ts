import { describe, expect, it } from "vitest";

import { summarizeWorkflowParams } from "./workflow-params-summary";

// #6615：执行日志补一条「工作流完整参数」——把执行载荷逐节点归一成命名参数。
describe("summarizeWorkflowParams", () => {
  it("UI 图：读 widgets_values_named，跳过说明节点，长文本缩略", () => {
    const nodes = summarizeWorkflowParams({
      nodes: [
        {
          id: 14,
          type: "ResolutionSelector",
          widgets_values_named: { aspect_ratio: "4:3", megapixels: 4, multiple: 32 },
        },
        { id: 27, type: "MarkdownNote", widgets_values_named: { text: "一大段说明" } },
        {
          id: 9,
          type: "SaveImage",
          title: "存图",
          widgets_values_named: { filename_prefix: "x".repeat(200) },
        },
      ],
    });
    expect(nodes.map((n) => n.id)).toEqual([14, 9]);
    expect(nodes[0]?.params).toEqual({ aspect_ratio: "4:3", megapixels: 4, multiple: 32 });
    const saved = nodes[1];
    expect(saved?.title).toBe("存图");
    expect(String(saved?.params["filename_prefix"]).length).toBeLessThan(200);
    expect(saved?.params["filename_prefix"]).toContain("…（200 字）");
  });

  it("UI 图缺 widgets_values_named：退回位置 widgets_values（键为 #序号）", () => {
    const nodes = summarizeWorkflowParams({
      nodes: [{ id: 3, type: "KSampler", widgets_values: [42, "fixed", 25, 4] }],
    });
    expect(nodes[0]?.params).toEqual({ "#0": 42, "#1": "fixed", "#2": 25, "#3": 4 });
  });

  it("API 图：class_type + inputs，连线引用折成来源标注", () => {
    const nodes = summarizeWorkflowParams({
      "3": { class_type: "KSampler", inputs: { seed: 7, steps: 25, images: [1, 0] } },
      "1": { class_type: "MarkdownNote", inputs: { text: "note" } },
    });
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toEqual({
      id: "3",
      params: { images: "←节点1", seed: 7, steps: 25 },
      type: "KSampler",
    });
  });

  it("空 / 非对象 / 无参数节点 → 空数组，不抛", () => {
    expect(summarizeWorkflowParams(null)).toEqual([]);
    expect(summarizeWorkflowParams("nope")).toEqual([]);
    expect(summarizeWorkflowParams({ nodes: [{ id: 1, type: "EmptyLatentImage" }] })).toEqual([]);
  });
});
